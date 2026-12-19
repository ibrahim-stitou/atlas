//! `atlas-ext-host` : lit des requêtes JSON sur l'entrée standard (une par ligne), répond sur la
//! sortie standard, et y écrit aussi les notifications des extensions. S'arrête quand Atlas ferme
//! l'entrée standard (Atlas fermé ou planté). Une extension inutilisée depuis 10 minutes est
//! déchargée ; elle sera rechargée (et réactivée) au prochain appel.

use std::io::{BufRead, Write};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

const IDLE: Duration = Duration::from_secs(600);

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
    let mut host = atlas_ext_host::Host::new(Arc::new(write.clone()))?;
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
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
