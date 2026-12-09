use std::path::PathBuf;

use lumen_claude::{ClaudeEvent, ClaudeOptions, ClaudeProcess, SessionInfo};
use lumen_core::Entry;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;

/// Une seule conversation Claude active en v0 ; le processus n'existe que pendant qu'elle est ouverte.
#[derive(Default)]
struct AppState {
    claude: Mutex<Option<ClaudeProcess>>,
}

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ── Système de fichiers ──────────────────────────────────────────────────────

#[tauri::command]
async fn list_dir(path: PathBuf) -> CmdResult<Vec<Entry>> {
    tauri::async_runtime::spawn_blocking(move || lumen_core::list_dir(&path))
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
async fn read_file(path: PathBuf) -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(move || lumen_core::read_text(&path))
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
async fn write_file(path: PathBuf, content: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || lumen_core::write_text(&path, &content))
        .await
        .map_err(err)?
        .map_err(err)
}

// ── Mesures ──────────────────────────────────────────────────────────────────

/// Mémoire physique du processus Lumen (cœur Rust), en octets.
/// La WebView tourne dans des processus séparés, non comptés ici.
#[tauri::command]
fn memory_usage() -> Option<usize> {
    memory_stats::memory_stats().map(|m| m.physical_mem)
}

// ── Claude Code ──────────────────────────────────────────────────────────────

#[tauri::command]
async fn claude_sessions(workspace: PathBuf) -> Vec<SessionInfo> {
    tauri::async_runtime::spawn_blocking(move || lumen_claude::list_sessions(&workspace))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn claude_start(
    app: AppHandle,
    state: State<'_, AppState>,
    options: ClaudeOptions,
) -> CmdResult<()> {
    let mut slot = state.claude.lock().await;
    if let Some(previous) = slot.take() {
        previous.stop().await;
    }
    let process = ClaudeProcess::spawn(&options, move |event: ClaudeEvent| {
        let _ = app.emit("claude://event", event);
    })
    .map_err(err)?;
    *slot = Some(process);
    Ok(())
}

#[tauri::command]
async fn claude_send(state: State<'_, AppState>, text: String) -> CmdResult<()> {
    let mut slot = state.claude.lock().await;
    let process = slot.as_mut().ok_or("Aucune conversation Claude active")?;
    process.send(&text).await.map_err(err)
}

#[tauri::command]
async fn claude_stop(state: State<'_, AppState>) -> CmdResult<()> {
    if let Some(process) = state.claude.lock().await.take() {
        process.stop().await;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            list_dir,
            read_file,
            write_file,
            memory_usage,
            claude_sessions,
            claude_start,
            claude_send,
            claude_stop,
        ])
        .run(tauri::generate_context!())
        .expect("échec du démarrage de Lumen");
}
