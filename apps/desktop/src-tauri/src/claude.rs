use std::collections::HashMap;
use std::path::PathBuf;

use atlas_claude::{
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
    blocking(move || atlas_claude::list_sessions(&workspace))
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn claude_start(
    app: AppHandle,
    state: State<'_, ClaudeState>,
    options: ClaudeOptions,
) -> CmdResult<()> {
    // Plugins d'extensions : seulement ceux des extensions installées.
    for dir in &options.plugin_dirs {
        crate::claude_plugin::check_plugin_dir(dir)?;
    }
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
    blocking(move || atlas_claude::read_transcript(&workspace, &id))
        .await
        .unwrap_or_default()
}

/// Fichier de transcription d'une session, pour l'ouvrir depuis la fiche Session.
#[tauri::command]
pub async fn claude_transcript_path(workspace: PathBuf, id: String) -> Option<PathBuf> {
    blocking(move || atlas_claude::transcript_path(&workspace, &id))
        .await
        .ok()
        .flatten()
}

/// Réponses d'Atlas au protocole de contrôle (autorisations, serveur MCP) et interruptions.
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

// ── Connexion ───────────────────────────────────────────────────────────────

/// État de connexion de Claude Code (non installé, non connecté, connecté et comment).
#[tauri::command]
pub async fn claude_auth_status() -> atlas_claude::AuthStatus {
    atlas_claude::auth::status().await
}

/// Méthode de connexion choisie dans les paramètres ; s'applique aux prochains processus.
#[tauri::command]
pub async fn claude_auth_configure(config: atlas_claude::AuthConfig) -> CmdResult<()> {
    blocking(move || atlas_claude::auth::configure(&config)).await
}

/// Chemin du CLI `claude`, pour lancer `claude auth login` dans un terminal d'Atlas.
#[tauri::command]
pub fn claude_binary() -> Option<PathBuf> {
    atlas_claude::process::resolve_binary()
}

#[tauri::command]
pub async fn claude_auth_logout() -> CmdResult<()> {
    atlas_claude::auth::logout().await.map_err(err)
}

#[tauri::command]
pub async fn claude_mcp_add(
    cwd: PathBuf,
    spec: atlas_claude::mcp::McpServerSpec,
) -> CmdResult<String> {
    atlas_claude::mcp::add(&cwd, &spec).await.map_err(err)
}

#[tauri::command]
pub async fn claude_mcp_remove(cwd: PathBuf, name: String, scope: String) -> CmdResult<String> {
    atlas_claude::mcp::remove(&cwd, &name, &scope)
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn claude_auth_test() -> atlas_claude::TestReport {
    atlas_claude::auth::test_connection().await
}

/// Range un secret dans le coffre du système ; la valeur ne revient jamais vers l'interface.
#[tauri::command]
pub async fn claude_secret_set(secret: atlas_claude::Secret, value: String) -> CmdResult<()> {
    blocking(move || atlas_claude::auth::set_secret(secret, &value))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn claude_secret_clear(secret: atlas_claude::Secret) -> CmdResult<()> {
    blocking(move || atlas_claude::auth::clear_secret(secret))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn claude_secret_has(secret: atlas_claude::Secret) -> CmdResult<bool> {
    blocking(move || atlas_claude::auth::has_secret(secret)).await
}
