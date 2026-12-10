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

#[tauri::command]
pub async fn replace_in_files(
    paths: Vec<PathBuf>,
    options: SearchOptions,
    replacement: String,
) -> CmdResult<lumen_core::replace::ReplaceResult> {
    blocking(move || lumen_core::replace::replace_in_files(&paths, &options, &replacement))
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

// ── Opérations de l'explorateur ──────────────────────────────────────────────

#[tauri::command]
pub async fn create_file(dir: PathBuf, name: String) -> CmdResult<PathBuf> {
    blocking(move || lumen_core::ops::create_file(&dir, &name))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn create_dir(dir: PathBuf, name: String) -> CmdResult<PathBuf> {
    blocking(move || lumen_core::ops::create_dir(&dir, &name))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn rename_path(path: PathBuf, name: String) -> CmdResult<PathBuf> {
    blocking(move || lumen_core::ops::rename(&path, &name))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn trash_path(path: PathBuf) -> CmdResult<()> {
    blocking(move || lumen_core::ops::trash(&path))
        .await?
        .map_err(err)
}

/// Montre le fichier dans l'explorateur du système (Explorateur Windows, Finder…).
#[tauri::command]
pub fn reveal_path(path: PathBuf) -> CmdResult<()> {
    use std::process::Command;
    let status = if cfg!(windows) {
        let mut arg = std::ffi::OsString::from("/select,");
        arg.push(&path);
        Command::new("explorer").arg(arg).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg("-R").arg(&path).spawn()
    } else {
        let dir = if path.is_dir() {
            path.as_path()
        } else {
            path.parent().unwrap_or(&path)
        };
        Command::new("xdg-open").arg(dir).spawn()
    };
    status.map(|_| ()).map_err(err)
}

/// Chemin du fichier de paramètres utilisateur, créé avec les valeurs par défaut s'il manque.
#[tauri::command]
pub async fn settings_path() -> CmdResult<PathBuf> {
    blocking(|| {
        let dir = lumen_dir(dirs::config_dir(), "dossier de configuration introuvable")?;
        let path = dir.join("settings.json");
        if !path.exists() {
            std::fs::create_dir_all(&dir).map_err(err)?;
            lumen_core::write_text(&path, DEFAULT_SETTINGS).map_err(err)?;
        }
        Ok(path)
    })
    .await?
}

const DEFAULT_SETTINGS: &str = r#"{
  // Paramètres de Lumen : écran Paramètres (Ctrl+,) ou ce fichier (Ctrl+S pour appliquer).
  // Seules les valeurs modifiées ont besoin de figurer ici ; les autres gardent leur valeur par défaut.
  "workbench.colorTheme": "dark",

  // Serveurs de langage supplémentaires ou remplaçant ceux du catalogue, par exemple :
  // "lsp.servers": { "Vue": { "command": "vue-language-server", "args": ["--stdio"], "extensions": ["vue"] } }
  "lsp.servers": {}
}
"#;

// ── Historique local ─────────────────────────────────────────────────────────

fn history_dir() -> CmdResult<PathBuf> {
    Ok(lumen_dir(dirs::data_local_dir(), "dossier de données introuvable")?.join("history"))
}

/// Dossier de Lumen dans `base` ; `LUMEN_USER_DIR` le remplace (tests de bout en bout :
/// paramètres et historique jetables, sans toucher à ceux de l'utilisateur).
fn lumen_dir(base: Option<PathBuf>, missing: &str) -> CmdResult<PathBuf> {
    if let Some(dir) = std::env::var_os("LUMEN_USER_DIR") {
        return Ok(PathBuf::from(dir));
    }
    Ok(base.ok_or(missing)?.join("Lumen"))
}

/// Copie le contenu enregistré dans l'historique local ; vrai si une version a été ajoutée.
#[tauri::command]
pub async fn history_save(path: PathBuf, text: String, max: usize) -> CmdResult<bool> {
    blocking(move || {
        lumen_core::history::save(&history_dir()?, &path, &text, max.min(500)).map_err(err)
    })
    .await?
}

#[tauri::command]
pub async fn history_list(path: PathBuf) -> CmdResult<Vec<lumen_core::history::HistoryEntry>> {
    blocking(move || lumen_core::history::list(&history_dir()?, &path).map_err(err)).await?
}

#[tauri::command]
pub async fn history_read(path: PathBuf, id: String) -> CmdResult<String> {
    blocking(move || lumen_core::history::read(&history_dir()?, &path, &id).map_err(err)).await?
}

/// Ouvre une adresse web dans le navigateur par défaut ; seuls http et https sont acceptés.
#[tauri::command]
pub fn open_external(url: String) -> CmdResult<()> {
    use std::process::Command;
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://"))
        || url.chars().any(|c| c.is_control() || c == '"')
    {
        return Err("adresse refusée : seuls les liens http et https s'ouvrent".into());
    }
    let child = if cfg!(windows) {
        Command::new("explorer").arg(&url).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(&url).spawn()
    } else {
        Command::new("xdg-open").arg(&url).spawn()
    };
    child.map(|_| ()).map_err(err)
}
