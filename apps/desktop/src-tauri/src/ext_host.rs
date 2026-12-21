//! Extensions avec code : dialogue avec `atlas-ext-host`, le processus qui exécute leurs
//! composants WebAssembly. Lancé au premier besoin, relancé s'il s'arrête ; Atlas n'exécute jamais
//! le code d'une extension dans son propre processus.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use crate::{CmdResult, blocking, err};

/// Au-delà, l'hôte est jugé bloqué. Il interrompt lui-même une extension après 5 s de code, mais un
/// appel peut attendre l'API (réseau, programme, choix de l'utilisateur : 150 s au plus en tout),
/// et la première compilation d'une extension TypeScript (environ 11 Mo) prend quelques secondes.
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(300);

type Pending = Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>>;

struct Running {
    child: Child,
    stdin: ChildStdin,
    pending: Pending,
    alive: Arc<AtomicBool>,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Pages des panneaux d'extension (`views.show-panel`), servies par le protocole `atlas-panel` :
/// clé `<extension>~<panneau>~<n>` → page. Chaque affichage reçoit une nouvelle clé.
#[derive(Default)]
pub struct Panels {
    pages: Mutex<Vec<(String, String)>>,
    next: AtomicU64,
}

/// Panneaux gardés au plus (les plus anciens sont oubliés).
const PANELS_KEPT: usize = 16;

/// Politique de la page : ni réseau, ni ressources extérieures ; scripts et styles de la page seulement.
const PANEL_CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";

/// Placé avant la page : `atlas.postMessage(texte)` envoie un message à l'extension.
const PANEL_BRIDGE: &str = "<script>window.atlas=Object.freeze({postMessage:function(m){parent.postMessage({atlasPanel:true,message:String(m)},'*')}});</script>";

impl Panels {
    /// Range la page et renvoie sa clé.
    fn store(&self, extension: &str, id: &str, html: &str) -> String {
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        let key = format!("{extension}~{id}~{n}");
        let prefix = format!("{extension}~{id}~");
        let mut pages = self.pages.lock().unwrap();
        pages.retain(|(k, _)| !k.starts_with(&prefix));
        pages.push((key.clone(), format!("{PANEL_BRIDGE}{html}")));
        let excess = pages.len().saturating_sub(PANELS_KEPT);
        pages.drain(..excess);
        key
    }

    fn page(&self, key: &str) -> Option<String> {
        let pages = self.pages.lock().unwrap();
        pages.iter().find(|(k, _)| k == key).map(|(_, p)| p.clone())
    }
}

/// Protocole `atlas-panel` : page d'un panneau, avec sa politique de sécurité (l'iframe est isolée
/// par `sandbox="allow-scripts"`).
pub fn panel_protocol(
    app: &AppHandle,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let key = request.uri().path().trim_start_matches('/');
    let key = percent_decode(key);
    match app.state::<Panels>().page(&key) {
        Some(page) => tauri::http::Response::builder()
            .header("Content-Type", "text/html; charset=utf-8")
            .header("Content-Security-Policy", PANEL_CSP)
            .header("X-Content-Type-Options", "nosniff")
            .body(page.into_bytes()),
        None => tauri::http::Response::builder()
            .status(404)
            .body(Vec::new()),
    }
    .unwrap_or_default()
}

pub(crate) fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let Some(b) = s
                .get(i + 1..i + 3)
                .and_then(|h| u8::from_str_radix(h, 16).ok())
        {
            out.push(b);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Default)]
pub struct ExtHost {
    next_id: AtomicU64,
    running: Mutex<Option<Running>>,
}

const NAME: &str = if cfg!(windows) {
    "atlas-ext-host.exe"
} else {
    "atlas-ext-host"
};

/// Binaires de l'hôte publiés avec chaque version d'Atlas, signés avec la clé des mises à jour.
const RELEASES: &str = "https://github.com/ibrahim-stitou/atlas-releases/releases/download";

/// Nom du binaire publié pour cette plateforme.
fn asset() -> Option<&'static str> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        Some("atlas-ext-host-x86_64-pc-windows-msvc.exe")
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some("atlas-ext-host-aarch64-apple-darwin")
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Some("atlas-ext-host-x86_64-apple-darwin")
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Some("atlas-ext-host-x86_64-unknown-linux-gnu")
    } else {
        None
    }
}

/// Vérifie la signature minisign `signature` (base64, format `tauri signer`) de `data` avec la clé
/// publique `pubkey` (base64, format de `tauri.conf.json`).
pub fn verify_signature(pubkey: &str, data: &[u8], signature: &str) -> Result<(), String> {
    use base64::Engine as _;
    let text = |b64: &str| {
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok())
    };
    let key = text(pubkey)
        .and_then(|t| minisign_verify::PublicKey::decode(&t).ok())
        .ok_or("clé publique illisible")?;
    let sig = text(signature)
        .and_then(|t| minisign_verify::Signature::decode(&t).ok())
        .ok_or("signature illisible")?;
    key.verify(data, &sig, false)
        .map_err(|_| "signature invalide : moteur refusé".to_string())
}

/// Dossier du moteur téléchargé pour cette version d'Atlas.
fn download_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(crate::fs::app_data_dir()?
        .join("ext-host")
        .join(app.package_info().version.to_string()))
}

/// Télécharge le moteur publié avec cette version d'Atlas, vérifie sa signature, puis l'installe
/// (une seule fois par version ; les versions précédentes sont retirées).
fn download(app: &AppHandle, dest: &std::path::Path) -> CmdResult<()> {
    let asset = asset().ok_or("moteur des extensions non disponible pour cette plateforme")?;
    let pubkey = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(Value::as_str)
        .ok_or("clé de vérification absente")?
        .to_string();
    let version = app.package_info().version.to_string();
    let url = format!("{RELEASES}/v{version}/{asset}");
    let _ = app.emit(
        "ext-host://message",
        json!({ "method": "downloading", "params": { "version": version } }),
    );
    let dir = dest.parent().ok_or("dossier invalide")?;
    std::fs::create_dir_all(dir).map_err(err)?;
    let tmp = dir.join(format!("{NAME}.part"));
    let site = "github.com";
    crate::spring::curl_site(
        &["--max-time", "900", "-o", &tmp.to_string_lossy(), &url],
        site,
    )?;
    let signature = crate::spring::curl_site(&[&format!("{url}.sig")], site)?;
    let data = std::fs::read(&tmp).map_err(err)?;
    if let Err(e) = verify_signature(&pubkey, &data, &String::from_utf8_lossy(&signature.stdout)) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("moteur des extensions : {e}"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755)).map_err(err)?;
    }
    std::fs::rename(&tmp, dest).map_err(err)?;
    // Les moteurs des versions précédentes ne servent plus.
    if let Some(root) = dir.parent()
        && let Ok(entries) = std::fs::read_dir(root)
    {
        for entry in entries.flatten() {
            if entry.path() != dir {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
    Ok(())
}

/// Exécutable de l'hôte : `ATLAS_EXT_HOST`, à côté d'Atlas (développement), sinon celui téléchargé
/// pour cette version, téléchargé au premier besoin.
fn host_binary(app: &AppHandle) -> CmdResult<PathBuf> {
    if let Some(path) = std::env::var_os("ATLAS_EXT_HOST") {
        return Ok(path.into());
    }
    let exe = std::env::current_exe().map_err(err)?;
    if let Some(path) = exe.parent().map(|d| d.join(NAME))
        && path.is_file()
    {
        return Ok(path);
    }
    let path = download_dir(app)?.join(NAME);
    if !path.is_file() {
        download(app, &path)?;
    }
    Ok(path)
}

fn spawn(app: &AppHandle) -> CmdResult<Running> {
    let mut cmd = Command::new(host_binary(app)?);
    // Composants compilés gardés d'un lancement à l'autre ; `ATLAS_EXT_CACHE` déjà défini l'emporte.
    if std::env::var_os("ATLAS_EXT_CACHE").is_none()
        && let Ok(dir) = app.path().app_cache_dir()
    {
        cmd.env("ATLAS_EXT_CACHE", dir.join("ext-host"));
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("moteur des extensions : {e}"))?;
    let stdin = child.stdin.take().ok_or("moteur des extensions : stdin")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("moteur des extensions : stdout")?;
    let pending: Pending = Arc::default();
    let alive = Arc::new(AtomicBool::new(true));
    let (reader_pending, reader_alive, app) = (pending.clone(), alive.clone(), app.clone());
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            match message.get("id").and_then(Value::as_u64) {
                Some(id) => {
                    if let Some(tx) = reader_pending.lock().unwrap().remove(&id) {
                        let _ = tx.send(message);
                    }
                }
                // Question d'une extension à Atlas (sélection, paramètres) : l'interface répond par
                // `extension_host_reply`.
                None if message["id"].is_string() && message.get("method").is_some() => {
                    let _ = app.emit("ext-host://request", message);
                }
                // Notification d'une extension (message à afficher…).
                None if message.get("method").is_some() => {
                    let mut message = message;
                    // Page d'un panneau : rangée pour le protocole `atlas-panel`, l'interface reçoit sa clé.
                    if message["method"] == "showPanel" {
                        let p = &message["params"];
                        let key = app.state::<Panels>().store(
                            p["extension"].as_str().unwrap_or_default(),
                            p["id"].as_str().unwrap_or_default(),
                            p["html"].as_str().unwrap_or_default(),
                        );
                        message["params"]["html"] = Value::Null;
                        message["params"]["key"] = json!(key);
                    }
                    let _ = app.emit("ext-host://message", message);
                }
                None => {}
            }
        }
        reader_alive.store(false, Ordering::Relaxed);
        for (_, tx) in reader_pending.lock().unwrap().drain() {
            let _ = tx.send(json!({ "error": "le moteur des extensions s'est arrêté" }));
        }
    });
    Ok(Running {
        child,
        stdin,
        pending,
        alive,
    })
}

impl ExtHost {
    /// Envoie une requête et attend la réponse ; lance l'hôte au besoin.
    fn request(&self, app: &AppHandle, method: &str, params: Value) -> CmdResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = mpsc::channel();
        {
            let mut running = self.running.lock().unwrap();
            if running
                .as_ref()
                .is_none_or(|r| !r.alive.load(Ordering::Relaxed))
            {
                *running = Some(spawn(app)?);
            }
            let r = running.as_mut().expect("lancé juste avant");
            r.pending.lock().unwrap().insert(id, tx);
            let line = json!({ "id": id, "method": method, "params": params });
            if writeln!(r.stdin, "{line}")
                .and_then(|()| r.stdin.flush())
                .is_err()
            {
                *running = None;
                return Err("le moteur des extensions ne répond pas".into());
            }
        }
        let Ok(response) = rx.recv_timeout(RESPONSE_TIMEOUT) else {
            // Bloqué : arrêté, il sera relancé à la prochaine demande.
            *self.running.lock().unwrap() = None;
            return Err("le moteur des extensions ne répond plus : il a été arrêté".into());
        };
        match response.get("error") {
            Some(Value::String(e)) => Err(e.clone()),
            Some(e) if !e.is_null() => Err(e.to_string()),
            _ => Ok(response.get("result").cloned().unwrap_or(Value::Null)),
        }
    }

    /// Réponse d'Atlas à une question d'une extension.
    fn reply(&self, line: Value) {
        if let Some(r) = self.running.lock().unwrap().as_mut() {
            let _ = writeln!(r.stdin, "{line}").and_then(|()| r.stdin.flush());
        }
    }

    pub fn stop(&self) {
        *self.running.lock().unwrap() = None;
    }
}

/// Exécute la commande `command` de l'extension `extension`, dont le composant est `main`.
#[tauri::command]
pub async fn extension_run_command(
    app: AppHandle,
    extension: String,
    main: String,
    command: String,
    args: Value,
    context: Context,
) -> CmdResult<Value> {
    let path = crate::extensions::component_path(&extension, &main)?;
    blocking(move || {
        let params = json!({
            "extension": extension,
            "path": path,
            "command": command,
            "args": args,
            "root": context.root,
            "permissions": context.permissions,
        });
        app.state::<ExtHost>().request(&app, "runCommand", params)
    })
    .await?
}

/// Charge et active l'extension (`activationEvents` réalisé).
#[tauri::command]
pub async fn extension_activate(
    app: AppHandle,
    extension: String,
    main: String,
    context: Context,
) -> CmdResult<()> {
    let path = crate::extensions::component_path(&extension, &main)?;
    blocking(move || {
        let params = json!({
            "extension": extension,
            "path": path,
            "root": context.root,
            "permissions": context.permissions,
        });
        app.state::<ExtHost>()
            .request(&app, "load", params)
            .map(|_| ())
    })
    .await?
}

/// Problèmes de `file` (chemin relatif au projet) selon l'extension, au format LSP.
#[tauri::command]
pub async fn extension_diagnose(
    app: AppHandle,
    extension: String,
    main: String,
    context: Context,
    file: String,
    text: String,
) -> CmdResult<Value> {
    let path = crate::extensions::component_path(&extension, &main)?;
    blocking(move || {
        let params = json!({
            "extension": extension,
            "path": path,
            "root": context.root,
            "permissions": context.permissions,
            "file": file,
            "text": text,
        });
        app.state::<ExtHost>().request(&app, "diagnose", params)
    })
    .await?
}

/// Fonctions exportées facultatives de l'extension (API 0.1.1) : `language` (complétion, survol,
/// actions de code, mise en forme), `treeChildren` (vue en arbre), `panelMessage` (panneau).
#[tauri::command]
pub async fn extension_call(
    app: AppHandle,
    extension: String,
    main: String,
    context: Context,
    method: String,
    params: Value,
) -> CmdResult<Value> {
    if !matches!(
        method.as_str(),
        "language" | "treeChildren" | "panelMessage"
    ) {
        return Err(format!("méthode refusée : {method}"));
    }
    let path = crate::extensions::component_path(&extension, &main)?;
    blocking(move || {
        let mut params = match params {
            Value::Object(map) => map,
            _ => serde_json::Map::new(),
        };
        params.insert("extension".into(), json!(extension));
        params.insert("path".into(), json!(path));
        params.insert("root".into(), json!(context.root));
        params.insert("permissions".into(), json!(context.permissions));
        app.state::<ExtHost>()
            .request(&app, &method, Value::Object(params))
    })
    .await?
}

/// Réponse de l'interface à une question d'une extension (`ext-host://request`).
#[tauri::command]
pub fn extension_host_reply(app: AppHandle, id: String, result: Value, error: Option<String>) {
    let line = match error {
        Some(e) => json!({ "id": id, "error": e }),
        None => json!({ "id": id, "result": result }),
    };
    app.state::<ExtHost>().reply(line);
}

/// Projet ouvert et droits accordés à l'extension, transmis à chaque appel.
#[derive(serde::Deserialize)]
pub struct Context {
    root: Option<String>,
    #[serde(default)]
    permissions: Vec<String>,
}

/// Oublie l'instance chargée d'une extension (mise à jour, désinstallation, désactivation).
#[tauri::command]
pub async fn extension_host_unload(app: AppHandle, extension: String) -> CmdResult<()> {
    blocking(move || {
        let host = app.state::<ExtHost>();
        // Sans hôte lancé, rien à oublier.
        if host.running.lock().unwrap().is_none() {
            return Ok(());
        }
        host.request(&app, "unload", json!({ "extension": extension }))
            .map(|_| ())
    })
    .await?
}

/// Profil des extensions appelées depuis le lancement de l'hôte (vide s'il n'est pas lancé).
#[tauri::command]
pub async fn extension_host_profile(app: AppHandle) -> CmdResult<Value> {
    blocking(move || {
        let host = app.state::<ExtHost>();
        if host.running.lock().unwrap().is_none() {
            return Ok(json!([]));
        }
        host.request(&app, "profile", json!({}))
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::verify_signature;

    // Clé et signature de test (`tauri signer`), jetables.
    const PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDA0RDE5RDVFRENBMTk4NEUKUldST21LSGNYcDNSQksyOTNOVmhCSGJKcEVQMmRpbm9pQXlySStGWE5yNnZuOVFGNTZocHVkVmUK";
    const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVST21LSGNYcDNSQlBma201cFJkM3V0SjJCakFnWUtBV3VPc3NybDk1bC9QODh1djV6eHk2aFRneUFxRk9kRjVrYmtiMU1Vc3pwZ1JCb3hpMFhvekdpMWVVN0MvMGFBeWcwPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3Njk1NjUxCWZpbGU6ZGF0YS5iaW4Ka2NIc3N5ZHZWYjByZUFlS2J0bjdVcTVhMkx1SERLeFJYMU1ibDlOeitJeUpzeU5EQ2dKUlVHRU5PMVNKY25XeE5FKzFRSnV3dVVXR0xYY2RzdUxFQXc9PQo=";

    #[test]
    fn signature_du_moteur() {
        assert!(verify_signature(PUBKEY, b"atlas-ext-host test\n", SIGNATURE).is_ok());
        let e = verify_signature(PUBKEY, b"atlas-ext-host modifie\n", SIGNATURE).unwrap_err();
        assert!(e.contains("signature invalide"), "{e}");
        assert!(verify_signature(PUBKEY, b"x", "pas du base64").is_err());
        assert!(verify_signature("", b"x", SIGNATURE).is_err());
        // Clé d'Atlas (tauri.conf.json) : la signature de test ne passe pas.
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let atlas = conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
        assert!(verify_signature(atlas, b"atlas-ext-host test\n", SIGNATURE).is_err());
    }
}
