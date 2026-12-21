//! Adaptateurs de débogage (Debug Adapter Protocol). Le cadrage `Content-Length` est celui du
//! LSP : on réutilise le transport de `atlas-lsp`, le protocole est géré côté interface.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use atlas_lsp::Server;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{CmdResult, err};

#[derive(Default)]
pub struct DapSessions {
    next_id: AtomicU32,
    open: Mutex<HashMap<u32, Server>>,
}

impl DapSessions {
    pub fn stop_all(&self) {
        self.open.lock().unwrap().clear();
    }
}

#[derive(Clone, Serialize)]
struct Message {
    id: u32,
    message: String,
}

#[tauri::command]
pub fn dap_start(
    app: AppHandle,
    sessions: State<'_, DapSessions>,
    command: PathBuf,
    args: Vec<String>,
    cwd: PathBuf,
) -> CmdResult<u32> {
    let id = sessions.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let msg_app = app.clone();
    let server = Server::spawn(
        &command,
        &args,
        &cwd,
        move |message| {
            let _ = msg_app.emit("dap://message", Message { id, message });
        },
        move |_stderr| {
            app.state::<DapSessions>().open.lock().unwrap().remove(&id);
            let _ = app.emit("dap://exit", id);
        },
    )
    .map_err(err)?;
    sessions.open.lock().unwrap().insert(id, server);
    Ok(id)
}

#[tauri::command]
pub fn dap_send(sessions: State<'_, DapSessions>, id: u32, message: String) -> CmdResult<()> {
    let open = sessions.open.lock().unwrap();
    let server = open.get(&id).ok_or("session de débogage terminée")?;
    server.send(&message).map_err(err)
}

#[tauri::command]
pub fn dap_stop(sessions: State<'_, DapSessions>, id: u32) {
    sessions.open.lock().unwrap().remove(&id);
}

/// Arrête les adaptateurs lancés par une page précédente (WebView rechargée).
#[tauri::command]
pub fn dap_stop_all(sessions: State<'_, DapSessions>) {
    sessions.stop_all();
}
