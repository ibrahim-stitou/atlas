use std::path::PathBuf;
use std::sync::Mutex;

use atlas_core::{Entry, FileItem, SearchOptions, SearchResult, WorkspaceWatcher};
use tauri::{AppHandle, Emitter, State};

use crate::{CmdResult, blocking, err};

#[tauri::command]
pub async fn list_dir(path: PathBuf) -> CmdResult<Vec<Entry>> {
    blocking(move || atlas_core::list_dir(&path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn read_file(path: PathBuf) -> CmdResult<String> {
    blocking(move || atlas_core::read_text(&path))
        .await?
        .map_err(err)
}

/// Rapports JUnit (Maven, Gradle) écrits depuis `since_ms` (millisecondes depuis l'époque Unix).
#[tauri::command]
pub async fn junit_reports(root: PathBuf, since_ms: u64) -> CmdResult<Vec<String>> {
    // Marge d'une seconde : certains systèmes de fichiers arrondissent la date de modification.
    let since =
        std::time::UNIX_EPOCH + std::time::Duration::from_millis(since_ms.saturating_sub(1000));
    blocking(move || atlas_core::junit::recent_reports(&root, since)).await
}

#[tauri::command]
pub async fn write_file(path: PathBuf, content: String) -> CmdResult<()> {
    blocking(move || atlas_core::write_text(&path, &content))
        .await?
        .map_err(err)
}

/// Vrai si le fichier porte l'attribut « lecture seule ».
#[tauri::command]
pub async fn is_readonly(path: PathBuf) -> CmdResult<bool> {
    blocking(move || std::fs::metadata(&path).map(|m| m.permissions().readonly()))
        .await?
        .map_err(err)
}

/// Pose ou retire l'attribut « lecture seule » (sous Unix : droit d'écriture du propriétaire seulement).
#[tauri::command]
pub async fn set_readonly(path: PathBuf, readonly: bool) -> CmdResult<()> {
    blocking(move || {
        let mut perms = std::fs::metadata(&path)?.permissions();
        set_readonly_flag(&mut perms, readonly);
        std::fs::set_permissions(&path, perms)
    })
    .await?
    .map_err(err)
}

#[cfg(unix)]
fn set_readonly_flag(perms: &mut std::fs::Permissions, readonly: bool) {
    use std::os::unix::fs::PermissionsExt;
    let mode = perms.mode();
    perms.set_mode(if readonly {
        mode & !0o222
    } else {
        mode | 0o200
    });
}

#[cfg(not(unix))]
fn set_readonly_flag(perms: &mut std::fs::Permissions, readonly: bool) {
    perms.set_readonly(readonly);
}

#[tauri::command]
pub async fn list_files(root: PathBuf) -> CmdResult<Vec<FileItem>> {
    blocking(move || atlas_core::list_files(&root)).await
}

/// Lignes par extension et plus gros fichiers du dossier (respecte .gitignore).
#[tauri::command]
pub async fn project_stats(root: PathBuf) -> CmdResult<atlas_core::stats::ProjectStats> {
    blocking(move || atlas_core::stats::project_stats(&root, 15)).await
}

#[tauri::command]
pub async fn search_text(root: PathBuf, options: SearchOptions) -> CmdResult<SearchResult> {
    blocking(move || atlas_core::search(&root, &options))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn replace_in_files(
    paths: Vec<PathBuf>,
    options: SearchOptions,
    replacement: String,
) -> CmdResult<atlas_core::replace::ReplaceResult> {
    blocking(move || atlas_core::replace::replace_in_files(&paths, &options, &replacement))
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
    blocking(move || atlas_core::ops::create_file(&dir, &name))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn create_dir(dir: PathBuf, name: String) -> CmdResult<PathBuf> {
    blocking(move || atlas_core::ops::create_dir(&dir, &name))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn rename_path(path: PathBuf, name: String) -> CmdResult<PathBuf> {
    blocking(move || atlas_core::ops::rename(&path, &name))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn move_path(path: PathBuf, dir: PathBuf) -> CmdResult<PathBuf> {
    blocking(move || atlas_core::ops::move_into(&path, &dir))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn trash_path(path: PathBuf) -> CmdResult<()> {
    blocking(move || atlas_core::ops::trash(&path))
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
        let dir = atlas_dir(dirs::config_dir(), "dossier de configuration introuvable")?;
        let path = dir.join("settings.json");
        if !path.exists() {
            std::fs::create_dir_all(&dir).map_err(err)?;
            atlas_core::write_text(&path, DEFAULT_SETTINGS).map_err(err)?;
        }
        Ok(path)
    })
    .await?
}

const DEFAULT_SETTINGS: &str = r#"{
  // Paramètres d'Atlas : écran Paramètres (Ctrl+,) ou ce fichier (Ctrl+S pour appliquer).
  // Seules les valeurs modifiées ont besoin de figurer ici ; les autres gardent leur valeur par défaut.
  "workbench.colorTheme": "dark",

  // Serveurs de langage supplémentaires ou remplaçant ceux du catalogue, par exemple :
  // "lsp.servers": { "Vue": { "command": "vue-language-server", "args": ["--stdio"], "extensions": ["vue"] } }
  "lsp.servers": {}
}
"#;

// ── Historique local ─────────────────────────────────────────────────────────

/// Identifiant de l'application (`identifier` de tauri.conf.json) : nom du dossier de données.
const APP_ID: &str = "io.github.ibrahimstitou.atlas";

/// Historique dans le dossier de données de l'application, et non dans `%LOCALAPPDATA%\Atlas` :
/// sous Windows, ce dernier est le dossier d'installation, vidé à la désinstallation.
fn history_dir() -> CmdResult<PathBuf> {
    Ok(app_data_dir()?.join("history"))
}

/// Dossier de données de l'application (historique, serveurs téléchargés) ; `ATLAS_USER_DIR` le remplace.
pub fn app_data_dir() -> CmdResult<PathBuf> {
    if let Some(dir) = std::env::var_os("ATLAS_USER_DIR") {
        return Ok(PathBuf::from(dir));
    }
    Ok(dirs::data_local_dir()
        .ok_or("dossier de données introuvable")?
        .join(APP_ID))
}

/// Identifiant de l'application quand elle s'appelait Lumen (dossiers repris au premier lancement).
const LEGACY_APP_ID: &str = "io.github.ibrahimstitou.lumen";

/// Au démarrage : reprend les réglages et l'historique laissés par Lumen, l'ancien nom de l'application.
/// Copie sans rien supprimer (une installation de Lumen peut encore s'en servir), et seulement
/// si Atlas n'a pas encore ses propres dossiers.
pub fn migrate_from_lumen() {
    if std::env::var_os("ATLAS_USER_DIR").is_some() {
        return;
    }
    if let Some(config) = dirs::config_dir() {
        copy_once(&[config.join("Lumen")], &config.join("Atlas"));
    }
    if let Some(base) = dirs::data_local_dir() {
        copy_once(
            &[
                base.join(LEGACY_APP_ID).join("history"),
                base.join("Lumen").join("history"),
            ],
            &base.join(APP_ID).join("history"),
        );
    }
}

/// Copie le premier dossier existant de `sources` vers `to`, si `to` n'existe pas encore.
/// Vrai si une copie a eu lieu ; un échec est journalisé et laisse `to` absent.
fn copy_once(sources: &[PathBuf], to: &std::path::Path) -> bool {
    if to.exists() {
        return false;
    }
    let Some(from) = sources.iter().find(|d| d.is_dir()) else {
        return false;
    };
    match copy_dir(from, to) {
        Ok(()) => true,
        Err(e) => {
            eprintln!("Atlas : {} non repris ({e})", from.display());
            let _ = std::fs::remove_dir_all(to);
            false
        }
    }
}

fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod history_tests {
    use super::*;

    #[test]
    fn app_id_matches_tauri_config() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], APP_ID);
    }

    #[test]
    fn copy_once_copies_first_source_and_never_overwrites() {
        let base = std::env::temp_dir().join(format!("atlas-copy-once-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (missing, old, to) = (base.join("absent"), base.join("old"), base.join("new"));
        std::fs::create_dir_all(old.join("abc")).unwrap();
        std::fs::write(old.join("abc").join("1.txt"), "v1").unwrap();

        assert!(copy_once(&[missing.clone(), old.clone()], &to));
        assert!(
            old.join("abc").join("1.txt").exists(),
            "la source reste en place"
        );
        assert_eq!(
            std::fs::read_to_string(to.join("abc").join("1.txt")).unwrap(),
            "v1"
        );

        // Destination déjà là : jamais écrasée.
        std::fs::write(old.join("abc").join("1.txt"), "v2").unwrap();
        assert!(!copy_once(std::slice::from_ref(&old), &to));
        assert_eq!(
            std::fs::read_to_string(to.join("abc").join("1.txt")).unwrap(),
            "v1"
        );
        assert!(!copy_once(&[missing], &base.join("other")));
        std::fs::remove_dir_all(&base).unwrap();
    }
}

/// Fichier de paramètres utilisateur, sans le créer (lu avant l'ouverture de la fenêtre).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn user_settings_file() -> Option<PathBuf> {
    atlas_dir(dirs::config_dir(), "")
        .ok()
        .map(|d| d.join("settings.json"))
}

/// Dossier d'Atlas dans `base` ; `ATLAS_USER_DIR` le remplace (tests de bout en bout :
/// paramètres et historique jetables, sans toucher à ceux de l'utilisateur).
fn atlas_dir(base: Option<PathBuf>, missing: &str) -> CmdResult<PathBuf> {
    if let Some(dir) = std::env::var_os("ATLAS_USER_DIR") {
        return Ok(PathBuf::from(dir));
    }
    Ok(base.ok_or(missing)?.join("Atlas"))
}

/// Copie le contenu enregistré dans l'historique local ; vrai si une version a été ajoutée.
#[tauri::command]
pub async fn history_save(path: PathBuf, text: String, max: usize) -> CmdResult<bool> {
    blocking(move || {
        atlas_core::history::save(&history_dir()?, &path, &text, max.min(500)).map_err(err)
    })
    .await?
}

#[tauri::command]
pub async fn history_list(path: PathBuf) -> CmdResult<Vec<atlas_core::history::HistoryEntry>> {
    blocking(move || atlas_core::history::list(&history_dir()?, &path).map_err(err)).await?
}

#[tauri::command]
pub async fn history_read(path: PathBuf, id: String) -> CmdResult<String> {
    blocking(move || atlas_core::history::read(&history_dir()?, &path, &id).map_err(err)).await?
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
