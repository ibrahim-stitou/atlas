use std::path::PathBuf;
use std::sync::Mutex;

use lumen_core::{Entry, FileItem, SearchOptions, SearchResult, WorkspaceWatcher};
use tauri::{AppHandle, Emitter, State};

use crate::{CmdResult, blocking, err};

#[tauri::command]
pub async fn list_dir(path: PathBuf) -> CmdResult<Vec<Entry>> {
    blocking(move || lumen_core::list_dir(&path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn read_file(path: PathBuf) -> CmdResult<String> {
    blocking(move || lumen_core::read_text(&path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn write_file(path: PathBuf, content: String) -> CmdResult<()> {
    blocking(move || lumen_core::write_text(&path, &content))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn list_files(root: PathBuf) -> CmdResult<Vec<FileItem>> {
    blocking(move || lumen_core::list_files(&root)).await
}

#[tauri::command]
pub async fn search_text(root: PathBuf, options: SearchOptions) -> CmdResult<SearchResult> {
    blocking(move || lumen_core::search(&root, &options))
        .await?
        .map_err(err)
}

/// Un seul workspace surveillé à la fois ; remplacer le watcher arrête l'ancien.
#[derive(Default)]
pub struct WatchState(Mutex<Option<WorkspaceWatcher>>);

#[tauri::command]
pub fn watch_workspace(
    app: AppHandle,
    state: State<'_, WatchState>,
    root: PathBuf,
) -> CmdResult<()> {
    let watcher = WorkspaceWatcher::new(&root, move |paths| {
        let paths: Vec<String> = paths
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        let _ = app.emit("fs://changed", paths);
    })
    .map_err(err)?;
    *state.0.lock().unwrap() = Some(watcher);
    Ok(())
}
