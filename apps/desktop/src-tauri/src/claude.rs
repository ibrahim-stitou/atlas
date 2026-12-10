use std::path::PathBuf;

use lumen_claude::{ClaudeEvent, ClaudeOptions, ClaudeProcess, SessionInfo};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;

use crate::{CmdResult, blocking, err};

/// Une seule conversation Claude active en v0 ; le processus n'existe que pendant qu'elle est ouverte.
#[derive(Default)]
pub struct ClaudeState(Mutex<Option<ClaudeProcess>>);

#[tauri::command]
pub async fn claude_sessions(workspace: PathBuf) -> Vec<SessionInfo> {
    blocking(move || lumen_claude::list_sessions(&workspace))
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn claude_start(
    app: AppHandle,
    state: State<'_, ClaudeState>,
    options: ClaudeOptions,
) -> CmdResult<()> {
    let mut slot = state.0.lock().await;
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
pub async fn claude_send(state: State<'_, ClaudeState>, text: String) -> CmdResult<()> {
    let mut slot = state.0.lock().await;
    let process = slot.as_mut().ok_or("Aucune conversation Claude active")?;
    process.send(&text).await.map_err(err)
}

/// Réponses de Lumen au protocole de contrôle (autorisations, serveur MCP) et interruptions.
#[tauri::command]
pub async fn claude_control(
    state: State<'_, ClaudeState>,
    message: serde_json::Value,
) -> CmdResult<()> {
    let mut slot = state.0.lock().await;
    let process = slot.as_mut().ok_or("Aucune conversation Claude active")?;
    process.send_control(&message).await.map_err(err)
}

#[tauri::command]
pub async fn claude_stop(state: State<'_, ClaudeState>) -> CmdResult<()> {
    if let Some(process) = state.0.lock().await.take() {
        process.stop().await;
    }
    Ok(())
}
