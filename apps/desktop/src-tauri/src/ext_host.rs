//! Extensions avec code : dialogue avec `atlas-ext-host`, le processus qui exécute leurs
//! composants WebAssembly. Lancé au premier besoin, relancé s'il s'arrête ; Atlas n'exécute jamais
//! le code d'une extension dans son propre processus.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use crate::{CmdResult, blocking, err};

/// Au-delà, l'hôte est jugé bloqué (il interrompt lui-même une extension après 5 s).
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(15);

type Pending = Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>>;

struct Running {
    child: Child,
    stdin: ChildStdin,
    pending: Pending,
    alive: Arc<AtomicBool>,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct ExtHost {
    next_id: AtomicU64,
    running: Mutex<Option<Running>>,
}

/// Exécutable de l'hôte : `ATLAS_EXT_HOST`, sinon à côté d'Atlas.
fn host_binary() -> CmdResult<PathBuf> {
    if let Some(path) = std::env::var_os("ATLAS_EXT_HOST") {
        return Ok(path.into());
    }
    let name = if cfg!(windows) {
        "atlas-ext-host.exe"
    } else {
        "atlas-ext-host"
    };
    let exe = std::env::current_exe().map_err(err)?;
    let path = exe.parent().map(|d| d.join(name)).unwrap_or_default();
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!(
            "moteur des extensions avec code absent ({name}) : il n'est pas encore fourni avec Atlas"
        ))
    }
}

fn spawn(app: &AppHandle) -> CmdResult<Running> {
    let mut cmd = Command::new(host_binary()?);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("moteur des extensions : {e}"))?;
    let stdin = child.stdin.take().ok_or("moteur des extensions : stdin")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("moteur des extensions : stdout")?;
    let pending: Pending = Arc::default();
    let alive = Arc::new(AtomicBool::new(true));
    let (reader_pending, reader_alive, app) = (pending.clone(), alive.clone(), app.clone());
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            match message.get("id").and_then(Value::as_u64) {
                Some(id) => {
                    if let Some(tx) = reader_pending.lock().unwrap().remove(&id) {
                        let _ = tx.send(message);
                    }
                }
                // Notification d'une extension (message à afficher…).
                None if message.get("method").is_some() => {
                    let _ = app.emit("ext-host://message", message);
                }
                None => {}
            }
        }
        reader_alive.store(false, Ordering::Relaxed);
        for (_, tx) in reader_pending.lock().unwrap().drain() {
            let _ = tx.send(json!({ "error": "le moteur des extensions s'est arrêté" }));
        }
    });
    Ok(Running {
        child,
        stdin,
        pending,
        alive,
    })
}

impl ExtHost {
    /// Envoie une requête et attend la réponse ; lance l'hôte au besoin.
    fn request(&self, app: &AppHandle, method: &str, params: Value) -> CmdResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = mpsc::channel();
        {
            let mut running = self.running.lock().unwrap();
            if running
                .as_ref()
                .is_none_or(|r| !r.alive.load(Ordering::Relaxed))
            {
                *running = Some(spawn(app)?);
            }
            let r = running.as_mut().expect("lancé juste avant");
            r.pending.lock().unwrap().insert(id, tx);
            let line = json!({ "id": id, "method": method, "params": params });
            if writeln!(r.stdin, "{line}")
                .and_then(|()| r.stdin.flush())
                .is_err()
            {
                *running = None;
                return Err("le moteur des extensions ne répond pas".into());
            }
        }
        let Ok(response) = rx.recv_timeout(RESPONSE_TIMEOUT) else {
            // Bloqué : arrêté, il sera relancé à la prochaine demande.
            *self.running.lock().unwrap() = None;
            return Err("le moteur des extensions ne répond plus : il a été arrêté".into());
        };
        match response.get("error") {
            Some(Value::String(e)) => Err(e.clone()),
            Some(e) if !e.is_null() => Err(e.to_string()),
            _ => Ok(response.get("result").cloned().unwrap_or(Value::Null)),
        }
    }

    pub fn stop(&self) {
        *self.running.lock().unwrap() = None;
    }
}

/// Exécute la commande `command` de l'extension `extension`, dont le composant est `main`.
#[tauri::command]
pub async fn extension_run_command(
    app: AppHandle,
    extension: String,
    main: String,
    command: String,
    args: Value,
) -> CmdResult<Value> {
    let path = crate::extensions::component_path(&extension, &main)?;
    blocking(move || {
        let params = json!({
            "extension": extension,
            "path": path,
            "command": command,
            "args": args,
        });
        app.state::<ExtHost>().request(&app, "runCommand", params)
    })
    .await?
}

/// Oublie l'instance chargée d'une extension (mise à jour, désinstallation, désactivation).
#[tauri::command]
pub async fn extension_host_unload(app: AppHandle, extension: String) -> CmdResult<()> {
    blocking(move || {
        let host = app.state::<ExtHost>();
        // Sans hôte lancé, rien à oublier.
        if host.running.lock().unwrap().is_none() {
            return Ok(());
        }
        host.request(&app, "unload", json!({ "extension": extension }))
            .map(|_| ())
    })
    .await?
}
