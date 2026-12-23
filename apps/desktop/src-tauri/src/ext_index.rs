//! Index Git des extensions Atlas : un dépôt public (`atlas-extensions`) publie `index.json`,
//! la liste des extensions avec, pour chaque version, l'URL du paquet et sa somme SHA-256.
//! Aucun serveur à héberger : les contributions passent par pull request, vérifiées en CI.
//!
//! Atlas ne fait pas confiance au frontend pour l'URL : il relit l'index, refuse les versions de
//! la liste de blocage, télécharge le paquet, refuse toute somme différente, vérifie la signature
//! minisign avec la clé de l'éditeur (retenue à la première installation), puis l'identifiant et
//! la version du manifeste.

use sha2::{Digest, Sha256};
use std::path::Path;

use crate::extensions::{MAX_SIZE, install, package_identity, root, uninstall};
use crate::{CmdResult, blocking, err};

const DEFAULT_INDEX: &str =
    "https://raw.githubusercontent.com/ibrahim-stitou/atlas-extensions/main/index.json";
/// Taille maximale de l'index.
const MAX_INDEX: u64 = 8 * 1024 * 1024;

/// Source de l'index : `ATLAS_EXT_INDEX` (URL ou fichier local, pour les essais) sinon le dépôt.
fn index_source() -> String {
    std::env::var("ATLAS_EXT_INDEX")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_INDEX.into())
}

fn is_https(url: &str) -> bool {
    url.starts_with("https://") && !url.contains(char::is_whitespace)
}

/// Contenu de `src` : URL HTTPS (redirections HTTPS seulement) ou, si `local` le permet, fichier.
fn fetch(src: &str, max: u64, local: bool, seconds: u32) -> Result<Vec<u8>, String> {
    if is_https(src) {
        let site = src
            .trim_start_matches("https://")
            .split('/')
            .next()
            .unwrap_or("le serveur");
        let max = max.to_string();
        let seconds = seconds.to_string();
        let out = crate::spring::curl_site(
            &[
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "--max-time",
                &seconds,
                "--max-filesize",
                &max,
                src,
            ],
            site,
        )?;
        return Ok(out.stdout);
    }
    if local && !src.contains("://") {
        let bytes = std::fs::read(Path::new(src)).map_err(err)?;
        if bytes.len() as u64 > max {
            return Err(format!("{src} : trop volumineux"));
        }
        return Ok(bytes);
    }
    Err(format!("adresse refusée (HTTPS seulement) : {src}"))
}

/// Somme SHA-256 de `bytes`, en hexadécimal minuscule.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Oublie la clé retenue de l'éditeur de `id` s'il n'a plus d'extension installée dans `root`.
pub fn forget_unused_pin(root: &Path, id: &str) {
    let Some(publisher) = id.split('.').next().map(str::to_lowercase) else {
        return;
    };
    let prefix = format!("{publisher}.");
    let used = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .any(|e| {
            let name = e.file_name().to_string_lossy().to_lowercase();
            e.path().is_dir() && name.starts_with(&prefix)
        });
    let path = pins_path(root);
    let Some(mut pins) = std::fs::read(&path).ok().and_then(|b| {
        serde_json::from_slice::<serde_json::Map<String, serde_json::Value>>(&b).ok()
    }) else {
        return;
    };
    if !used && pins.remove(&publisher).is_some() {
        let _ = std::fs::write(&path, serde_json::Value::Object(pins).to_string());
    }
}

/// Version à installer, d'après l'index.
#[derive(Debug, PartialEq)]
pub struct Package {
    pub url: String,
    pub sha256: String,
    /// Signature minisign du paquet.
    pub signature: String,
    pub publisher: String,
    /// Clé publique minisign de l'éditeur (`RW…`).
    pub public_key: String,
}

/// Raison du blocage de `id` `version`, si l'index la retire.
pub fn blocked(index: &serde_json::Value, id: &str, version: &str) -> Option<String> {
    index["blocklist"].as_array()?.iter().find_map(|b| {
        let same = b["id"].as_str()?.eq_ignore_ascii_case(id);
        let versions = b["versions"].as_array();
        let covered = versions.is_none_or(|v| v.iter().any(|x| x.as_str() == Some(version)));
        (same && covered).then(|| b["reason"].as_str().unwrap_or("retirée").to_string())
    })
}

/// La version `version` de `id` dans l'index, avec la clé de son éditeur.
pub fn find_package(index: &serde_json::Value, id: &str, version: &str) -> Result<Package, String> {
    if let Some(reason) = blocked(index, id, version) {
        return Err(format!("{id} {version} est bloquée : {reason}"));
    }
    let ext = index["extensions"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|e| e["id"].as_str().is_some_and(|x| x.eq_ignore_ascii_case(id)))
        .ok_or_else(|| format!("{id} n'est pas dans l'index des extensions"))?;
    let entry = ext["versions"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|v| v["version"].as_str() == Some(version))
        .ok_or_else(|| format!("{id} {version} n'est pas dans l'index des extensions"))?;
    let url = entry["url"].as_str().unwrap_or_default().to_string();
    let sha = entry["sha256"].as_str().unwrap_or_default().to_lowercase();
    if url.is_empty() {
        return Err(format!("{id} {version} : pas d'adresse de paquet"));
    }
    if sha.len() != 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!(
            "{id} {version} : somme SHA-256 absente ou invalide"
        ));
    }
    let signature = entry["signature"].as_str().unwrap_or_default().to_string();
    if signature.is_empty() {
        return Err(format!("{id} {version} n'est pas signée, paquet refusé"));
    }
    let publisher = id.split('.').next().unwrap_or_default().to_lowercase();
    let public_key = index["publishers"][&publisher]
        .as_str()
        .filter(|k| !k.is_empty())
        .ok_or_else(|| format!("{id} : clé de l'éditeur « {publisher} » absente de l'index"))?
        .to_string();
    Ok(Package {
        url,
        sha256: sha,
        signature,
        publisher,
        public_key,
    })
}

/// La signature minisign `signature` de `bytes` est-elle celle de la clé `public_key` ?
pub fn verify_signature(bytes: &[u8], signature: &str, public_key: &str) -> Result<(), String> {
    let key = minisign_verify::PublicKey::from_base64(public_key.trim())
        .map_err(|_| "clé de l'éditeur illisible".to_string())?;
    let sig = minisign_verify::Signature::decode(signature)
        .map_err(|_| "signature du paquet illisible".to_string())?;
    key.verify(bytes, &sig, false).map_err(|_| {
        "signature du paquet invalide pour la clé de l'éditeur, paquet refusé".to_string()
    })
}

/// Clés des éditeurs retenues à la première installation (`.publisher-keys.json`).
fn pins_path(root: &Path) -> std::path::PathBuf {
    root.join(".publisher-keys.json")
}

/// Refuse une clé d'éditeur différente de celle retenue ; retient la première vue.
pub fn check_pin(root: &Path, publisher: &str, key: &str, save: bool) -> Result<(), String> {
    let path = pins_path(root);
    let mut pins: serde_json::Map<String, serde_json::Value> = std::fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    match pins.get(publisher).and_then(|v| v.as_str()) {
        Some(known) if known.trim() != key.trim() => Err(format!(
            "la clé de l'éditeur « {publisher} » a changé depuis la première installation : paquet refusé. Si l'éditeur a annoncé ce changement, désinstallez ses extensions puis réinstallez-les."
        )),
        Some(_) => Ok(()),
        None if save => {
            pins.insert(publisher.into(), key.trim().into());
            std::fs::create_dir_all(root).map_err(err)?;
            std::fs::write(&path, serde_json::Value::Object(pins).to_string()).map_err(err)
        }
        None => Ok(()),
    }
}

/// Vérifie le paquet téléchargé : somme, puis identifiant et version de son manifeste.
pub fn check_package(bytes: &[u8], id: &str, version: &str, sha: &str) -> Result<(), String> {
    if sha256_hex(bytes) != sha {
        return Err(format!(
            "{id} {version} : la somme SHA-256 du paquet ne correspond pas à l'index, paquet refusé"
        ));
    }
    let (got_id, got_version) = package_identity(bytes)?;
    if !got_id.eq_ignore_ascii_case(id) || got_version != version {
        return Err(format!(
            "le paquet contient {got_id} {got_version} au lieu de {id} {version}, paquet refusé"
        ));
    }
    Ok(())
}

/// Index lu en ligne ; la dernière copie lue (`.index-cache.json`) le remplace hors ligne, pour
/// que la liste de blocage s'applique toujours. L'installation, elle, exige l'index en ligne.
fn read_index(root: &Path, cached: bool) -> Result<(serde_json::Value, bool), String> {
    let src = index_source();
    let local = !src.contains("://");
    let cache = root.join(".index-cache.json");
    let online = fetch(&src, MAX_INDEX, local, 30).and_then(|bytes| {
        serde_json::from_slice::<serde_json::Value>(&bytes)
            .map_err(|e| format!("index des extensions illisible : {e}"))
    });
    match online {
        Ok(value) => {
            let _ = std::fs::create_dir_all(root);
            let _ = std::fs::write(&cache, value.to_string());
            Ok((value, local))
        }
        Err(e) if cached => std::fs::read(&cache)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .map(|v| (v, local))
            .ok_or(e),
        Err(e) => Err(e),
    }
}

/// Adresse de la fiche détaillée de `id`, à côté de l'index (`details/<id>.json`).
pub fn details_source(index: &str, id: &str) -> Result<String, String> {
    let ok = id.split_once('.').is_some_and(|(p, n)| {
        let part =
            |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        part(p) && part(n)
    });
    if !ok {
        return Err(format!("identifiant invalide : {id}"));
    }
    let id = id.to_lowercase();
    let base = index
        .rsplit_once(['/', '\\'])
        .map(|(dir, _)| dir)
        .unwrap_or(".");
    Ok(format!("{base}/details/{id}.json"))
}

/// Fiche détaillée de `id` (README, droits, contributions, captures), JSON brut.
#[tauri::command]
pub async fn extension_index_details(id: String) -> CmdResult<String> {
    blocking(move || {
        let src = index_source();
        let local = !src.contains("://");
        let bytes = fetch(&details_source(&src, &id)?, MAX_INDEX, local, 30)?;
        let value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|e| format!("fiche illisible : {e}"))?;
        Ok(value.to_string())
    })
    .await?
}

/// Type d'image reconnu à ses premiers octets (PNG, JPEG, WebP, GIF).
pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.starts_with(b"GIF8") {
        Some("image/gif")
    } else {
        None
    }
}

/// Image SVG : la balise `<svg` dans le premier kilo-octet (après un en-tête XML ou des commentaires).
pub fn is_svg(bytes: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).to_lowercase();
    let start = head.trim_start_matches('\u{feff}').trim_start();
    start.starts_with('<') && head.contains("<svg")
}

/// Image distante en `data:` : la fenêtre n'affiche pas d'image distante elle-même, pour
/// qu'un contenu injecté (réponse de Claude, README) ne puisse rien envoyer à un serveur.
fn image_data_url(url: &str, svg: bool) -> Result<String, String> {
    use base64::Engine;
    if !is_https(url) {
        return Err(format!("adresse refusée (HTTPS seulement) : {url}"));
    }
    let bytes = fetch(url, 3 * 1024 * 1024, false, 30)?;
    let mime = image_type(&bytes)
        .or_else(|| (svg && is_svg(&bytes)).then_some("image/svg+xml"))
        .ok_or("ce fichier n'est pas une image reconnue")?;
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    ))
}

/// Capture d'écran d'une fiche, en `data:` (le panneau n'affiche pas d'image distante).
#[tauri::command]
pub async fn extension_index_image(url: String) -> CmdResult<String> {
    blocking(move || image_data_url(&url, false)).await?
}

/// Image HTTPS de l'aperçu Markdown (badges SVG compris), en `data:`. Dans une balise
/// `<img>`, un SVG n'exécute pas de script.
#[tauri::command]
pub async fn markdown_image(url: String) -> CmdResult<String> {
    blocking(move || image_data_url(&url, true)).await?
}

/// L'index des extensions, JSON brut.
#[tauri::command]
pub async fn extension_index() -> CmdResult<String> {
    let root = root()?;
    blocking(move || read_index(&root, true).map(|(v, _)| v.to_string())).await?
}

/// Installe la version `version` de `id` d'après l'index, après vérification du paquet.
#[tauri::command]
pub async fn extension_install_index(id: String, version: String) -> CmdResult<String> {
    let root = root()?;
    blocking(move || {
        let (index, local) = read_index(&root, false)?;
        let package = find_package(&index, &id, &version)?;
        check_pin(&root, &package.publisher, &package.public_key, false)?;
        let bytes = fetch(&package.url, MAX_SIZE, local, 300)?;
        check_package(&bytes, &id, &version, &package.sha256)?;
        verify_signature(&bytes, &package.signature, &package.public_key)?;
        check_pin(&root, &package.publisher, &package.public_key, true)?;
        let installed = install(&bytes, &root)?;
        if !installed.eq_ignore_ascii_case(&id) {
            let _ = uninstall(&root, &installed);
            return Err(format!("le paquet a installé {installed} au lieu de {id}"));
        }
        Ok(installed)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn package(id: &str, version: &str) -> Vec<u8> {
        let (publisher, name) = id.split_once('.').unwrap();
        let mut buf = std::io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut buf);
        zip.start_file::<_, ()>("atlas-extension.json", Default::default())
            .unwrap();
        write!(
            zip,
            r#"{{"name":"{name}","publisher":"{publisher}","version":"{version}","engines":{{"atlas":">=0.1.0"}}}}"#
        )
        .unwrap();
        zip.finish().unwrap();
        buf.into_inner()
    }

    #[test]
    fn somme_sha256() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    const PK: &str = "RWQf3Mxi+r105hOhSsEc91D2VjYyjDjHlzYKHi3hkvjlIymPUGJJ5LSD";
    const SIG: &str = "untrusted comment: signature from atlas-extensions\nRUQf3Mxi+r105nHkewejHQym8swoPGbo1RRQLoievnl+gRU8v4VpMY7xOrP6RbNKlKvcU15RIPFjBiyTQTyjWEkp/2d62qzBWAs=\ntrusted comment: file:x\nMeUq6+FKgUfDUH3wxCnjL/uj1Fi/X32xt+YeWZ+b4CBhMiR1He3zG8R1GaMv5mxOrmtPAxX/DKiY4mJc9V31AQ==\n";

    #[test]
    fn signature_de_l_editeur() {
        assert!(verify_signature(b"abc", SIG, PK).is_ok());
        assert!(verify_signature(b"abd", SIG, PK).is_err());
        let autre = "RWQf3Mxi+r105hOhSsEc91D2VjYyjDjHlzYKHi3hkvjlIymPUGJJ5LSE";
        assert!(verify_signature(b"abc", SIG, autre).is_err());
        assert!(verify_signature(b"abc", "n'importe quoi", PK).is_err());
    }

    #[test]
    fn version_dans_l_index() {
        let sha = "a".repeat(64);
        let index = serde_json::json!({
        "publishers": { "acme": PK },
        "blocklist": [{ "id": "acme.hello", "versions": ["0.2.0"], "reason": "vole les jetons" }],
        "extensions": [{ "id": "acme.hello", "versions": [
            { "version": "0.4.0", "url": "https://x/h.atlasx", "sha256": sha, "signature": SIG },
            { "version": "0.3.0", "url": "https://x/old.atlasx", "sha256": "court", "signature": SIG },
            { "version": "0.2.0", "url": "https://x/b.atlasx", "sha256": sha, "signature": SIG },
            { "version": "0.1.0", "url": "https://x/n.atlasx", "sha256": sha },
        ]}, { "id": "autre.x", "versions": [
            { "version": "1.0.0", "url": "https://x/x.atlasx", "sha256": sha, "signature": SIG },
        ]}]});
        let p = find_package(&index, "ACME.hello", "0.4.0").unwrap();
        assert_eq!(
            (p.url.as_str(), p.publisher.as_str(), p.public_key.as_str()),
            ("https://x/h.atlasx", "acme", PK)
        );
        assert!(find_package(&index, "acme.hello", "0.3.0").is_err());
        assert!(
            find_package(&index, "acme.hello", "0.2.0")
                .unwrap_err()
                .contains("vole les jetons")
        );
        assert!(
            find_package(&index, "acme.hello", "0.1.0")
                .unwrap_err()
                .contains("signée")
        );
        assert!(
            find_package(&index, "autre.x", "1.0.0")
                .unwrap_err()
                .contains("clé de l'éditeur")
        );
        assert!(find_package(&index, "acme.hello", "9.9.9").is_err());
        assert!(find_package(&index, "acme.autre", "0.4.0").is_err());
        assert_eq!(blocked(&index, "acme.hello", "0.4.0"), None);
    }

    #[test]
    fn cle_retenue() {
        let root = std::env::temp_dir().join(format!("atlas-pins-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        assert!(check_pin(&root, "acme", "K1", false).is_ok());
        assert!(!pins_path(&root).exists());
        assert!(check_pin(&root, "acme", "K1", true).is_ok());
        assert!(check_pin(&root, "acme", "K1", true).is_ok());
        assert!(
            check_pin(&root, "acme", "K2", false)
                .unwrap_err()
                .contains("a changé")
        );
        assert!(check_pin(&root, "autre", "K2", true).is_ok());
        std::fs::create_dir_all(root.join("acme.hello")).unwrap();
        forget_unused_pin(&root, "acme.hello");
        assert!(check_pin(&root, "acme", "K2", false).is_err());
        std::fs::remove_dir_all(root.join("acme.hello")).unwrap();
        forget_unused_pin(&root, "acme.hello");
        assert!(check_pin(&root, "acme", "K2", false).is_ok());
        assert!(check_pin(&root, "autre", "K3", false).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn paquet_verifie() {
        let bytes = package("acme.hello", "0.4.0");
        let sha = sha256_hex(&bytes);
        assert!(check_package(&bytes, "acme.hello", "0.4.0", &sha).is_ok());
        let e = check_package(&bytes, "acme.hello", "0.4.0", &"0".repeat(64)).unwrap_err();
        assert!(e.contains("SHA-256"));
        assert!(check_package(&bytes, "acme.autre", "0.4.0", &sha).is_err());
        assert!(check_package(&bytes, "acme.hello", "0.5.0", &sha).is_err());
    }

    #[test]
    fn reconnait_un_svg() {
        assert!(is_svg(b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"));
        assert!(is_svg(
            "\u{feff}<?xml version=\"1.0\"?>\n<!-- badge -->\n<SVG width=\"20\">".as_bytes()
        ));
        assert!(!is_svg(b"<html><body>404</body></html>"));
        assert!(!is_svg(b"texte <svg> plus loin"));
        assert!(!is_svg(b"\x89PNG\r\n\x1a\n"));
    }

    #[test]
    fn fiche_et_images() {
        assert_eq!(
            details_source("https://h/r/main/index.json", "Acme.Hello").unwrap(),
            "https://h/r/main/details/acme.hello.json"
        );
        assert_eq!(
            details_source("C:\\x\\index.json", "a.b").unwrap(),
            "C:\\x/details/a.b.json"
        );
        for bad in ["../x", "a.b/../c", "a", "a.b.c", "a./b"] {
            assert!(
                details_source("https://h/index.json", bad).is_err(),
                "{bad}"
            );
        }
        assert_eq!(image_type(b"\x89PNG\r\n\x1a\nxxxx"), Some("image/png"));
        assert_eq!(image_type(b"<svg onload=x>"), None);
    }

    #[test]
    fn adresses_refusees() {
        assert!(fetch("http://x/i.json", 10, false, 5).is_err());
        assert!(fetch("file:///c/x", 10, true, 5).is_err());
        assert!(fetch("C:/x.json", 10, false, 5).is_err());
    }
}
