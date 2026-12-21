use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use atlas_lsp::Server;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{CmdResult, err};

#[derive(Default)]
pub struct LspServers {
    next_id: AtomicU32,
    open: Mutex<HashMap<u32, Server>>,
}

impl LspServers {
    pub fn stop_all(&self) {
        self.open.lock().unwrap().clear();
    }
}

/// Fin d'un serveur, avec la fin de sa sortie d'erreur.
#[derive(Clone, Serialize)]
struct Exit {
    id: u32,
    stderr: String,
}

#[derive(Clone, Serialize)]
struct Message {
    id: u32,
    message: String,
}

/// TypeScript global à utiliser quand le projet n'a pas le sien.
#[tauri::command]
pub fn lsp_tsserver(root: PathBuf) -> Option<String> {
    atlas_lsp::global_tsserver(&root).map(|p| p.to_string_lossy().into_owned())
}

/// `tsc` de TypeScript 7 ou plus, serveur de langage natif (`--lsp --stdio`), si c'est le seul
/// TypeScript disponible pour le projet.
#[tauri::command]
pub fn lsp_typescript_native(root: PathBuf) -> Option<String> {
    atlas_lsp::native_typescript(&root).map(|p| p.to_string_lossy().into_owned())
}

/// Commande qui lance Eclipse JDT LS pour le projet `root`, ou `None` s'il n'est pas installé.
#[derive(Serialize)]
pub struct Launch {
    command: String,
    args: Vec<String>,
}

#[tauri::command]
pub async fn lsp_jdtls_launch(
    root: PathBuf,
    max_heap: Option<String>,
) -> CmdResult<Option<Launch>> {
    use atlas_lsp::jdtls;
    let base = crate::fs::app_data_dir()?;
    let Some(home) = jdtls::installed(&base) else {
        return Ok(None);
    };
    let launcher = jdtls::launcher(&home)
        .ok_or("lanceur Equinox introuvable dans l'installation de JDT LS")?;
    let (java, _) = tauri::async_runtime::spawn_blocking(jdtls::find_java)
        .await
        .map_err(err)?
        .map_err(|best| match best {
            Some(v) => format!(
                "le serveur Java demande Java {} ou plus récent pour tourner (trouvé : Java {v}). Installez un JDK {} (adoptium.net) ou définissez JAVA_HOME ; vos projets peuvent toujours viser une version plus ancienne.",
                jdtls::MIN_JAVA,
                jdtls::MIN_JAVA
            ),
            None => format!(
                "Java est introuvable : installez un JDK {} ou plus récent (adoptium.net), ou définissez JAVA_HOME.",
                jdtls::MIN_JAVA
            ),
        })?;
    let data = jdtls::data_dir(&base, &root);
    let heap = max_heap.filter(|h| h.len() <= 6 && h.chars().all(|c| c.is_ascii_alphanumeric()));
    let args = jdtls::args(
        &home,
        &launcher,
        &data,
        jdtls::lombok_jar().as_deref(),
        heap.as_deref().unwrap_or("2G"),
    );
    Ok(Some(Launch {
        command: java.to_string_lossy().into_owned(),
        args,
    }))
}

/// Chemin du premier exécutable trouvé parmi `names` (PATH, puis dossiers d'outils connus).
#[tauri::command]
pub fn lsp_find(names: Vec<String>) -> Option<String> {
    names
        .iter()
        .find_map(|n| {
            // Chemin explicite (paramètres) ou nom à chercher dans le PATH.
            let path = std::path::Path::new(n);
            if path.is_absolute() {
                path.is_file().then(|| path.to_path_buf())
            } else {
                atlas_lsp::install::find_tool(n)
            }
        })
        .map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn lsp_start(
    app: AppHandle,
    servers: State<'_, LspServers>,
    command: PathBuf,
    args: Vec<String>,
    root: PathBuf,
) -> CmdResult<u32> {
    let id = servers.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let msg_app = app.clone();
    let server = Server::spawn(
        &command,
        &args,
        &root,
        move |message| {
            let _ = msg_app.emit("lsp://message", Message { id, message });
        },
        move |stderr| {
            app.state::<LspServers>().open.lock().unwrap().remove(&id);
            let _ = app.emit("lsp://exit", Exit { id, stderr });
        },
    )
    .map_err(err)?;
    servers.open.lock().unwrap().insert(id, server);
    Ok(id)
}

#[tauri::command]
pub fn lsp_send(servers: State<'_, LspServers>, id: u32, message: String) -> CmdResult<()> {
    let open = servers.open.lock().unwrap();
    let server = open.get(&id).ok_or("serveur de langage arrêté")?;
    server.send(&message).map_err(err)
}

#[tauri::command]
pub fn lsp_stop(servers: State<'_, LspServers>, id: u32) {
    servers.open.lock().unwrap().remove(&id);
}

/// Fichier du cache des sources de bibliothèques Java (`jdt-sources/<jar>/<classe>.java`).
#[tauri::command]
pub fn jdt_source_path(name: String) -> CmdResult<String> {
    let base = crate::fs::app_data_dir()?.join("jdt-sources");
    let mut path = base.clone();
    for part in name.split('/') {
        // Noms venus du serveur : jamais de remontée ni de chemin absolu.
        let clean: String = part
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || "._-".contains(c) {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        if clean.is_empty() || clean.starts_with('.') {
            return Err("nom de source invalide".into());
        }
        path.push(clean);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(err)?;
    }
    Ok(path.to_string_lossy().into_owned())
}

/// Greffon de débogage Java chargé par JDT LS (`bundles`), s'il est installé.
#[tauri::command]
pub fn java_debug_bundle() -> CmdResult<Option<String>> {
    let base = crate::fs::app_data_dir()?;
    Ok(atlas_lsp::jdtls::debug_installed(&base).map(|p| p.to_string_lossy().into_owned()))
}

/// Télécharge le greffon de débogage Java (installations de JDT LS antérieures au débogueur).
#[tauri::command]
pub async fn java_debug_install() -> CmdResult<String> {
    let base = crate::fs::app_data_dir()?;
    let jar = tauri::async_runtime::spawn_blocking(move || atlas_lsp::jdtls::install_debug(&base))
        .await
        .map_err(err)??;
    Ok(jar.to_string_lossy().into_owned())
}

/// Arrête les serveurs lancés par une page précédente (WebView rechargée).
#[tauri::command]
pub fn lsp_stop_all(servers: State<'_, LspServers>) {
    servers.stop_all();
}

/// Commande d'installation du serveur `name`, pour la montrer avant de la lancer.
#[tauri::command]
pub fn lsp_install_plan(name: String) -> Option<String> {
    if name == JDTLS {
        use atlas_lsp::jdtls;
        return Some(format!(
            "téléchargement d'Eclipse JDT LS {} (environ {} Mo, download.eclipse.org) dans le dossier de données d'Atlas",
            jdtls::VERSION,
            jdtls::SIZE_MB
        ));
    }
    if name == SQLS {
        use atlas_lsp::sqls;
        return sqls::asset().map(|(asset, _)| {
            format!(
                "téléchargement de sqls {} (environ {} Mo, github.com/sqls-server) dans le dossier de données d'Atlas : {asset}",
                sqls::VERSION,
                sqls::SIZE_MB
            )
        });
    }
    atlas_lsp::install::plan(&name).map(|p| p.display())
}

/// Nom du serveur Java dans le catalogue de l'interface.
const JDTLS: &str = "Eclipse JDT LS";
/// Nom du serveur SQL (sqls) dans le catalogue de l'interface.
const SQLS: &str = "SQL";

/// sqls : celui installé par Atlas, sinon celui du PATH ; `None` s'il est absent.
#[tauri::command]
pub fn lsp_sqls_path() -> CmdResult<Option<String>> {
    let base = crate::fs::app_data_dir()?;
    Ok(atlas_lsp::sqls::installed(&base)
        .or_else(|| atlas_lsp::install::find_tool("sqls"))
        .map(|p| p.to_string_lossy().into_owned()))
}

/// Installe le serveur `name` du catalogue ; renvoie la fin de la sortie de l'installeur.
#[tauri::command]
pub async fn lsp_install(name: String) -> CmdResult<String> {
    use std::time::Duration;
    if name == JDTLS {
        let base = crate::fs::app_data_dir()?;
        let home = tauri::async_runtime::spawn_blocking(move || {
            atlas_lsp::jdtls::download_and_install(&base)
        })
        .await
        .map_err(err)??;
        return Ok(format!(
            "Eclipse JDT LS {} installé dans {}",
            atlas_lsp::jdtls::VERSION,
            home.display()
        ));
    }
    if name == SQLS {
        let base = crate::fs::app_data_dir()?;
        let exe = tauri::async_runtime::spawn_blocking(move || {
            atlas_lsp::sqls::download_and_install(&base)
        })
        .await
        .map_err(err)??;
        return Ok(format!(
            "sqls {} installé : {}",
            atlas_lsp::sqls::VERSION,
            exe.display()
        ));
    }
    let plan = atlas_lsp::install::plan(&name)
        .ok_or("installation automatique indisponible pour ce serveur")?;
    let program = atlas_lsp::install::find_tool(plan.program).ok_or_else(|| {
        format!(
            "« {} » est introuvable : installez d'abord {}.",
            plan.program, plan.requires
        )
    })?;
    let mut cmd = tokio::process::Command::new(&program);
    cmd.args(plan.args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = tokio::time::timeout(Duration::from_secs(15 * 60), cmd.output())
        .await
        .map_err(|_| "l'installation n'a pas fini après 15 minutes".to_string())?
        .map_err(err)?;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let tail: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let tail = tail[tail.len().saturating_sub(12)..].join("\n");
    if out.status.success() {
        Ok(tail)
    } else {
        Err(format!("{} a échoué :\n{tail}", plan.display()))
    }
}
