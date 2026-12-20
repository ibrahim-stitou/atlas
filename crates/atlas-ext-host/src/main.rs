//! `atlas-ext-host` : lit des requêtes JSON sur l'entrée standard (une par ligne), répond sur la
//! sortie standard, et y écrit aussi les notifications des extensions. S'arrête quand Atlas ferme
//! l'entrée standard (Atlas fermé ou planté). Une extension inutilisée depuis 10 minutes est
//! déchargée ; elle sera rechargée (et réactivée) au prochain appel.
//!
//! Pendant un appel, une extension peut interroger Atlas (sélection, paramètres) : l'hôte écrit
//! `{ id: "h<n>", method, params }` et attend la réponse `{ id: "h<n>", result | error }`.

use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

const IDLE: Duration = Duration::from_secs(600);
/// Délai de réponse d'Atlas à une question d'une extension ; plus long quand l'utilisateur doit
/// choisir ou saisir quelque chose.
const REPLY: Duration = Duration::from_secs(5);
const REPLY_USER: Duration = Duration::from_secs(120);
const USER_QUESTIONS: [&str; 3] = ["window.ask", "window.quickPick", "window.inputBox"];

fn main() -> anyhow::Result<()> {
    let out = Arc::new(Mutex::new(std::io::stdout()));
    let write = {
        let out = out.clone();
        move |v: serde_json::Value| {
            let mut out = out.lock().unwrap_or_else(|e| e.into_inner());
            let _ = writeln!(out, "{v}");
            let _ = out.flush();
        }
    };
    let (reply_tx, reply_rx) = mpsc::channel::<serde_json::Value>();
    let reply_rx = Mutex::new(reply_rx);
    let next = AtomicU64::new(1);
    let call = {
        let write = write.clone();
        move |method: &str, params: serde_json::Value| -> Result<serde_json::Value, String> {
            let id = format!("h{}", next.fetch_add(1, Ordering::Relaxed));
            write(serde_json::json!({ "id": id, "method": method, "params": params }));
            let rx = reply_rx.lock().unwrap_or_else(|e| e.into_inner());
            let limit = if USER_QUESTIONS.contains(&method) {
                REPLY_USER
            } else {
                REPLY
            };
            let deadline = std::time::Instant::now() + limit;
            loop {
                let left = deadline.saturating_duration_since(std::time::Instant::now());
                let reply = rx
                    .recv_timeout(left)
                    .map_err(|_| format!("{method} : pas de réponse d'Atlas"))?;
                // Une réponse en retard à une question précédente est ignorée.
                if reply["id"].as_str() != Some(id.as_str()) {
                    continue;
                }
                return match reply.get("error").and_then(|e| e.as_str()) {
                    Some(e) => Err(e.to_string()),
                    None => Ok(reply["result"].clone()),
                };
            }
        }
    };
    let mut host = atlas_ext_host::Host::new(Arc::new(write.clone()), Arc::new(call))?;
    // Composants compilés gardés d'un lancement à l'autre (dossier de cache d'Atlas).
    if let Some(dir) = std::env::var_os("ATLAS_EXT_CACHE") {
        host = host.with_cache(dir.into());
    }
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            // Réponses d'Atlas à nos questions : remises directement à l'appel en attente.
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line)
                && v.get("method").is_none()
                && v["id"].as_str().is_some_and(|id| id.starts_with('h'))
            {
                let _ = reply_tx.send(v);
                continue;
            }
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    loop {
        let line = match rx.recv_timeout(Duration::from_secs(60)) {
            Ok(line) => line,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                host.unload_idle(IDLE);
                continue;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(request) => {
                if request.get("method").and_then(|m| m.as_str()) == Some("shutdown") {
                    break;
                }
                write(host.handle(&request));
            }
            Err(e) => {
                write(serde_json::json!({ "id": null, "error": format!("JSON invalide : {e}") }))
            }
        }
    }
    Ok(())
}
