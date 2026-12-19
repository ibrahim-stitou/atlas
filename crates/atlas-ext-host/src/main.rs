//! `atlas-ext-host` : lit des requêtes JSON sur l'entrée standard (une par ligne), répond sur la
//! sortie standard, et y écrit aussi les notifications des extensions. S'arrête quand Atlas ferme
//! l'entrée standard (Atlas fermé ou planté).

use std::io::{BufRead, Write};
use std::sync::{Arc, Mutex};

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
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(request) => {
                let response = host.handle(&request);
                if request.get("method").and_then(|m| m.as_str()) == Some("shutdown") {
                    break;
                }
                write(response);
            }
            Err(e) => {
                write(serde_json::json!({ "id": null, "error": format!("JSON invalide : {e}") }))
            }
        }
    }
    Ok(())
}
