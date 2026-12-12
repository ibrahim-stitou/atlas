use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use atlas_lsp::Server;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{CmdResult, err};

#[derive(Default)]
pub struct LspServers {
    next_id: AtomicU32,
    open: Mutex<HashMap<u32, Server>>,
}

impl LspServers {
    pub fn stop_all(&self) {
        self.open.lock().unwrap().clear();
    }
}

#[derive(Clone, Serialize)]
struct Message {
    id: u32,
    message: String,
}

/// TypeScript global à utiliser quand le projet n'a pas le sien.
#[tauri::command]
pub fn lsp_tsserver(root: PathBuf) -> Option<String> {
    atlas_lsp::global_tsserver(&root).map(|p| p.to_string_lossy().into_owned())
}

/// Chemin du premier exécutable trouvé parmi `names` (PATH, puis dossiers d'outils connus).
#[tauri::command]
pub fn lsp_find(names: Vec<String>) -> Option<String> {
    names
        .iter()
        .find_map(|n| {
            // Chemin explicite (paramètres) ou nom à chercher dans le PATH.
            let path = std::path::Path::new(n);
            if path.is_absolute() {
                path.is_file().then(|| path.to_path_buf())
            } else {
                atlas_lsp::install::find_tool(n)
            }
        })
        .map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn lsp_start(
    app: AppHandle,
    servers: State<'_, LspServers>,
    command: PathBuf,
    args: Vec<String>,
    root: PathBuf,
) -> CmdResult<u32> {
    let id = servers.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let msg_app = app.clone();
    let server = Server::spawn(
        &command,
        &args,
        &root,
        move |message| {
            let _ = msg_app.emit("lsp://message", Message { id, message });
        },
        move || {
            app.state::<LspServers>().open.lock().unwrap().remove(&id);
            let _ = app.emit("lsp://exit", id);
        },
    )
    .map_err(err)?;
    servers.open.lock().unwrap().insert(id, server);
    Ok(id)
}

#[tauri::command]
pub fn lsp_send(servers: State<'_, LspServers>, id: u32, message: String) -> CmdResult<()> {
    let open = servers.open.lock().unwrap();
    let server = open.get(&id).ok_or("serveur de langage arrêté")?;
    server.send(&message).map_err(err)
}

#[tauri::command]
pub fn lsp_stop(servers: State<'_, LspServers>, id: u32) {
    servers.open.lock().unwrap().remove(&id);
}

/// Arrête les serveurs lancés par une page précédente (WebView rechargée).
#[tauri::command]
pub fn lsp_stop_all(servers: State<'_, LspServers>) {
    servers.stop_all();
}

/// Commande d'installation du serveur `name`, pour la montrer avant de la lancer.
#[tauri::command]
pub fn lsp_install_plan(name: String) -> Option<String> {
    atlas_lsp::install::plan(&name).map(|p| p.display())
}

/// Installe le serveur `name` du catalogue ; renvoie la fin de la sortie de l'installeur.
#[tauri::command]
pub async fn lsp_install(name: String) -> CmdResult<String> {
    use std::time::Duration;
    let plan = atlas_lsp::install::plan(&name)
        .ok_or("installation automatique indisponible pour ce serveur")?;
    let program = atlas_lsp::install::find_tool(plan.program).ok_or_else(|| {
        format!(
            "« {} » est introuvable : installez d'abord {}.",
            plan.program, plan.requires
        )
    })?;
    let mut cmd = tokio::process::Command::new(&program);
    cmd.args(plan.args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = tokio::time::timeout(Duration::from_secs(15 * 60), cmd.output())
        .await
        .map_err(|_| "l'installation n'a pas fini après 15 minutes".to_string())?
        .map_err(err)?;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let tail: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let tail = tail[tail.len().saturating_sub(12)..].join("\n");
    if out.status.success() {
        Ok(tail)
    } else {
        Err(format!("{} a échoué :\n{tail}", plan.display()))
    }
}
