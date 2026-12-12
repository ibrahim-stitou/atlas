use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use atlas_term::{Profile, Shell, Terminal};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{CmdResult, err};

#[derive(Default)]
pub struct Terminals {
    next_id: AtomicU32,
    open: Mutex<HashMap<u32, Terminal>>,
}

#[derive(Clone, Serialize)]
struct Output {
    id: u32,
    data: String,
}

#[derive(Clone, Serialize)]
struct Exit {
    id: u32,
    code: Option<u32>,
}

#[tauri::command]
pub fn term_spawn(
    app: AppHandle,
    terms: State<'_, Terminals>,
    cwd: PathBuf,
    shell: Option<Shell>,
    cols: u16,
    rows: u16,
) -> CmdResult<u32> {
    let id = terms.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let out_app = app.clone();
    let exit_app = app.clone();
    let term = Terminal::spawn(
        &cwd,
        shell.as_ref(),
        cols,
        rows,
        move |data| {
            let _ = out_app.emit("term://output", Output { id, data });
        },
        move |code| {
            exit_app
                .state::<Terminals>()
                .open
                .lock()
                .unwrap()
                .remove(&id);
            let _ = exit_app.emit("term://exit", Exit { id, code });
        },
    )
    .map_err(err)?;
    terms.open.lock().unwrap().insert(id, term);
    Ok(id)
}

#[tauri::command]
pub fn term_write(terms: State<'_, Terminals>, id: u32, data: String) -> CmdResult<()> {
    let mut open = terms.open.lock().unwrap();
    open.get_mut(&id)
        .ok_or("terminal fermé")?
        .write(&data)
        .map_err(err)
}

#[tauri::command]
pub fn term_resize(terms: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> CmdResult<()> {
    let open = terms.open.lock().unwrap();
    open.get(&id)
        .ok_or("terminal fermé")?
        .resize(cols, rows)
        .map_err(err)
}

#[tauri::command]
pub fn term_kill(terms: State<'_, Terminals>, id: u32) {
    // Le Drop de Terminal arrête le shell.
    let removed = terms.open.lock().unwrap().remove(&id);
    drop(removed);
}

#[tauri::command]
pub fn term_profiles() -> Vec<Profile> {
    atlas_term::profiles()
}
