use std::path::PathBuf;

use lumen_git::{PendingChanges, RepoStatus};

use crate::{CmdResult, blocking, err};

#[tauri::command]
pub async fn git_status(path: PathBuf) -> CmdResult<Option<RepoStatus>> {
    blocking(move || lumen_git::status(&path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_head_text(path: PathBuf) -> CmdResult<Option<String>> {
    blocking(move || lumen_git::head_text(&path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_stage(root: PathBuf, paths: Vec<String>) -> CmdResult<()> {
    blocking(move || lumen_git::stage(&root, &paths))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_unstage(root: PathBuf, paths: Vec<String>) -> CmdResult<()> {
    blocking(move || lumen_git::unstage(&root, &paths))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_discard(root: PathBuf, paths: Vec<String>) -> CmdResult<()> {
    blocking(move || lumen_git::discard(&root, &paths))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_commit(root: PathBuf, message: String, amend: bool) -> CmdResult<String> {
    blocking(move || lumen_git::commit(&root, &message, amend))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_sync(root: PathBuf, action: String) -> CmdResult<String> {
    blocking(move || lumen_git::sync(&root, &action))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_branches(root: PathBuf) -> CmdResult<Vec<String>> {
    blocking(move || lumen_git::branches(&root))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_switch(root: PathBuf, branch: String, create: bool) -> CmdResult<()> {
    blocking(move || lumen_git::switch(&root, &branch, create))
        .await?
        .map_err(err)
}

/// Changements qui seront validés, pour rédiger le message de commit.
#[tauri::command]
pub async fn git_pending(root: PathBuf) -> CmdResult<PendingChanges> {
    blocking(move || lumen_git::pending_changes(&root))
        .await?
        .map_err(err)
}
