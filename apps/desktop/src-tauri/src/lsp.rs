use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use lumen_lsp::Server;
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
    lumen_lsp::global_tsserver(&root).map(|p| p.to_string_lossy().into_owned())
}

/// Chemin du premier exécutable trouvé dans le PATH parmi `names`.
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
                lumen_lsp::which(n)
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
