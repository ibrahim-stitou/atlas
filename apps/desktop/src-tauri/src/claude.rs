use std::collections::HashMap;
use std::path::PathBuf;

use lumen_claude::{
    AssistOptions, ClaudeEvent, ClaudeOptions, ClaudeProcess, ImageAttachment, SessionInfo,
    TranscriptItem,
};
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
pub async fn claude_send(
    state: State<'_, ClaudeState>,
    text: String,
    images: Option<Vec<ImageAttachment>>,
) -> CmdResult<()> {
    let mut slot = state.0.lock().await;
    let process = slot.as_mut().ok_or("Aucune conversation Claude active")?;
    process
        .send_with_images(&text, &images.unwrap_or_default())
        .await
        .map_err(err)
}

/// Messages d'une session passée, pour les réafficher à la reprise.
#[tauri::command]
pub async fn claude_transcript(workspace: PathBuf, id: String) -> Vec<TranscriptItem> {
    blocking(move || lumen_claude::read_transcript(&workspace, &id))
        .await
        .unwrap_or_default()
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

// ── Processus d'assistance : complétion en ligne, Ctrl+K, textes courts ─────

/// Processus d'assistance par canal (ex. « complete-3 », « edit-12 »), indépendants du panneau.
#[derive(Default)]
pub struct AssistState(Mutex<HashMap<String, ClaudeProcess>>);

impl AssistState {
    /// À la fermeture : arrêt sans attendre (les processus sont tués à leur libération).
    pub fn stop_all(&self) {
        if let Ok(mut map) = self.0.try_lock() {
            map.clear();
        }
    }
}

#[derive(Clone, serde::Serialize)]
struct AssistEvent {
    channel: String,
    event: ClaudeEvent,
}

fn valid_channel(channel: &str) -> CmdResult<()> {
    let ok = !channel.is_empty()
        && channel.len() <= 40
        && channel
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-');
    if ok {
        Ok(())
    } else {
        Err("canal invalide".into())
    }
}

#[tauri::command]
pub async fn assist_start(
    app: AppHandle,
    state: State<'_, AssistState>,
    channel: String,
    options: AssistOptions,
) -> CmdResult<()> {
    valid_channel(&channel)?;
    let mut map = state.0.lock().await;
    if let Some(previous) = map.remove(&channel) {
        previous.stop().await;
    }
    let name = channel.clone();
    let process = ClaudeProcess::spawn_assist(&options, move |event: ClaudeEvent| {
        let _ = app.emit(
            "assist://event",
            AssistEvent {
                channel: name.clone(),
                event,
            },
        );
    })
    .map_err(err)?;
    map.insert(channel, process);
    Ok(())
}

#[tauri::command]
pub async fn assist_send(
    state: State<'_, AssistState>,
    channel: String,
    text: String,
) -> CmdResult<()> {
    let mut map = state.0.lock().await;
    let process = map
        .get_mut(&channel)
        .ok_or("processus d'assistance arrêté")?;
    process.send(&text).await.map_err(err)
}

/// Interruption de la réponse en cours (protocole de contrôle), le processus reste prêt.
#[tauri::command]
pub async fn assist_interrupt(
    state: State<'_, AssistState>,
    channel: String,
    request_id: String,
) -> CmdResult<()> {
    let mut map = state.0.lock().await;
    let Some(process) = map.get_mut(&channel) else {
        return Ok(());
    };
    let message = serde_json::json!({
        "type": "control_request",
        "request_id": request_id,
        "request": { "subtype": "interrupt" }
    });
    process.send_control(&message).await.map_err(err)
}

/// Arrête tous les processus d'assistance (interface rechargée : ses canaux sont perdus).
#[tauri::command]
pub async fn assist_reset(state: State<'_, AssistState>) -> CmdResult<()> {
    let processes: Vec<_> = state.0.lock().await.drain().map(|(_, p)| p).collect();
    for process in processes {
        process.stop().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn assist_stop(state: State<'_, AssistState>, channel: String) -> CmdResult<()> {
    let process = state.0.lock().await.remove(&channel);
    if let Some(process) = process {
        process.stop().await;
    }
    Ok(())
}
