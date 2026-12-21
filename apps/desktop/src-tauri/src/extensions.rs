//! Extensions installées : paquets `.atlasx` (manifeste `atlas-extension.json` à la racine) ou
//! `.vsix` de VS Code (manifeste `extension/package.json`), extraits dans
//! `<données>/extensions/<éditeur.nom>/`. Le cœur ne fait qu'installer, lister et retirer :
//! l'interface lit les manifestes et enregistre les contributions (thèmes, snippets, langages,
//! serveurs de langage). Le code des extensions (composant WebAssembly) s'exécute hors d'Atlas,
//! dans `atlas-ext-host` (`ext_host.rs`).

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::fs::app_data_dir;
use crate::{CmdResult, blocking, err};

/// Manifeste d'un paquet Atlas.
const ATLAS_MANIFEST: &str = "atlas-extension.json";
/// Manifeste d'un paquet VS Code, et dossier de ses fichiers dans l'archive.
const VSIX_MANIFEST: &str = "extension/package.json";
const VSIX_PREFIX: &str = "extension/";
/// Taille maximale une fois extrait : une archive piégée ne doit pas remplir le disque.
pub(crate) const MAX_SIZE: u64 = 256 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Atlas,
    Vsix,
}

impl Kind {
    fn manifest(self) -> &'static str {
        match self {
            Kind::Atlas => ATLAS_MANIFEST,
            Kind::Vsix => "package.json",
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Installed {
    pub id: String,
    pub dir: String,
    pub kind: Kind,
    /// Manifeste brut : l'interface le valide et le normalise.
    pub manifest: String,
    /// Provenance retenue par Atlas (`open-vsx`), pour chercher les mises à jour.
    pub source: Option<String>,
}

/// Provenance des extensions installées depuis un registre : `{ id: source }`.
const SOURCES: &str = ".sources.json";

fn read_sources(root: &Path) -> std::collections::BTreeMap<String, String> {
    std::fs::read(root.join(SOURCES))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// Retient (ou oublie, avec `None`) la provenance de `id`.
pub(crate) fn set_source(root: &Path, id: &str, source: Option<&str>) {
    let mut all = read_sources(root);
    let changed = match source {
        Some(s) => all.insert(id.to_string(), s.to_string()).as_deref() != Some(s),
        None => all.remove(id).is_some(),
    };
    if changed && let Ok(text) = serde_json::to_vec_pretty(&all) {
        let _ = std::fs::write(root.join(SOURCES), text);
    }
}

pub(crate) fn root() -> CmdResult<PathBuf> {
    Ok(app_data_dir()?.join("extensions"))
}

/// Identifiant `éditeur.nom`, en minuscules ; refusé s'il pourrait sortir du dossier.
pub fn extension_id(manifest: &serde_json::Value) -> Result<String, String> {
    let field = |key: &str| {
        manifest
            .get(key)
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("manifeste incomplet : « {key} » manquant"))
    };
    let id = format!("{}.{}", field("publisher")?, field("name")?).to_lowercase();
    let valid = id.len() <= 128
        && !id.starts_with('.')
        && !id.contains("..")
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    if valid {
        Ok(id)
    } else {
        Err(format!("identifiant d'extension invalide : {id}"))
    }
}

/// Composant WebAssembly `main` de l'extension installée `id` ; refusé s'il sort de son dossier.
pub fn component_path(id: &str, main: &str) -> CmdResult<PathBuf> {
    component_in(&root()?, id, main)
}

fn component_in(root: &Path, id: &str, main: &str) -> CmdResult<PathBuf> {
    extension_id(&serde_json::json!({ "publisher": "x", "name": id }))?;
    let rel = Path::new(main);
    let inside = !main.is_empty()
        && rel
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)));
    if !inside || rel.extension().and_then(|e| e.to_str()) != Some("wasm") {
        return Err(format!("composant invalide : {main}"));
    }
    let path = root.join(id).join(rel);
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!("composant introuvable : {main}"))
    }
}

/// Identifiant et version du paquet `bytes`, sans l'installer.
pub(crate) fn package_identity(bytes: &[u8]) -> Result<(String, String), String> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|e| format!("archive illisible : {e}"))?;
    let (_, manifest) = read_manifest(&mut archive)?;
    let version = manifest["version"].as_str().unwrap_or_default().to_string();
    Ok((extension_id(&manifest)?, version))
}

/// Type et manifeste du paquet.
fn read_manifest<R: Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
) -> Result<(Kind, serde_json::Value), String> {
    for (kind, name) in [(Kind::Atlas, ATLAS_MANIFEST), (Kind::Vsix, VSIX_MANIFEST)] {
        if let Ok(mut entry) = archive.by_name(name) {
            let mut text = String::new();
            entry
                .read_to_string(&mut text)
                .map_err(|e| format!("{name} illisible : {e}"))?;
            let value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
                .map_err(|e| format!("{name} invalide : {e}"))?;
            return Ok((kind, value));
        }
    }
    Err(format!(
        "ce fichier n'est pas une extension : ni {ATLAS_MANIFEST} ni {VSIX_MANIFEST}"
    ))
}

/// Installe (ou met à jour) le paquet `bytes` dans `root` ; renvoie son identifiant.
/// L'ancienne version n'est remplacée qu'une fois la nouvelle entièrement extraite.
pub fn install(bytes: &[u8], root: &Path) -> Result<String, String> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|e| format!("archive illisible : {e}"))?;
    let (kind, manifest) = read_manifest(&mut archive)?;
    let id = extension_id(&manifest)?;
    let prefix = if kind == Kind::Vsix { VSIX_PREFIX } else { "" };

    std::fs::create_dir_all(root).map_err(err)?;
    let staging = root.join(format!(".{id}.installing"));
    let _ = std::fs::remove_dir_all(&staging);
    let result = extract(&mut archive, prefix, &staging);
    if let Err(e) = result {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    let dest = root.join(&id);
    if dest.exists() {
        std::fs::remove_dir_all(&dest).map_err(err)?;
    }
    std::fs::rename(&staging, &dest).map_err(err)?;
    // Une installation depuis un fichier ou l'index remplace une éventuelle version d'Open VSX.
    set_source(root, &id, None);
    Ok(id)
}

/// Extrait les entrées sous `prefix` dans `dest`, sans jamais en sortir.
fn extract<R: Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    prefix: &str,
    dest: &Path,
) -> Result<(), String> {
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(err)?;
        let Some(name) = entry.enclosed_name() else {
            return Err(format!("chemin refusé dans l'archive : {}", entry.name()));
        };
        let Ok(rel) = name.strip_prefix(prefix.trim_end_matches('/')) else {
            continue; // [Content_Types].xml, extension.vsixmanifest…
        };
        if rel.as_os_str().is_empty() {
            continue;
        }
        let path = dest.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&path).map_err(err)?;
            continue;
        }
        total += entry.size();
        if total > MAX_SIZE {
            return Err("extension trop volumineuse (plus de 256 Mo une fois extraite)".into());
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(err)?;
        }
        let mut file = std::fs::File::create(&path).map_err(err)?;
        std::io::copy(&mut entry, &mut file).map_err(err)?;
    }
    Ok(())
}

/// Extensions de `root`, triées par identifiant ; un dossier sans manifeste lisible est ignoré.
pub fn list(root: &Path) -> Vec<Installed> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let sources = read_sources(root);
    let mut out: Vec<Installed> = entries
        .flatten()
        .filter(|e| e.path().is_dir() && !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| {
            let dir = e.path();
            let (kind, manifest) = [Kind::Atlas, Kind::Vsix].into_iter().find_map(|kind| {
                std::fs::read_to_string(dir.join(kind.manifest()))
                    .ok()
                    .map(|text| (kind, text))
            })?;
            let id = e.file_name().to_string_lossy().into_owned();
            Some(Installed {
                source: sources.get(&id).cloned(),
                id,
                dir: dir.to_string_lossy().into_owned(),
                kind,
                manifest,
            })
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

pub(crate) fn uninstall(root: &Path, id: &str) -> Result<(), String> {
    let manifest = serde_json::json!({ "publisher": "x", "name": id });
    // Même règle que l'installation : pas de « .. » ni de séparateur.
    extension_id(&manifest)?;
    let dir = root.join(id);
    if !dir.is_dir() {
        return Err(format!("extension introuvable : {id}"));
    }
    std::fs::remove_dir_all(dir).map_err(err)
}

#[tauri::command]
pub async fn extensions_list() -> CmdResult<Vec<Installed>> {
    let root = root()?;
    blocking(move || list(&root)).await
}

/// Installe le paquet `.atlasx` ou `.vsix` choisi par l'utilisateur.
#[tauri::command]
pub async fn extension_install(path: PathBuf) -> CmdResult<String> {
    let root = root()?;
    blocking(move || {
        let bytes = std::fs::read(&path).map_err(err)?;
        install(&bytes, &root)
    })
    .await?
}

#[tauri::command]
pub async fn extension_uninstall(id: String) -> CmdResult<()> {
    let root = root()?;
    blocking(move || {
        uninstall(&root, &id)?;
        set_source(&root, &id, None);
        crate::ext_index::forget_unused_pin(&root, &id);
        Ok(())
    })
    .await?
}

// ── Open VSX ────────────────────────────────────────────────────────────────

const OPEN_VSX: &str = "https://open-vsx.org";

/// `éditeur.nom` découpé, si l'identifiant est sûr à mettre dans une URL.
fn open_vsx_parts(id: &str) -> Result<(&str, &str), String> {
    let (publisher, name) = id
        .split_once('.')
        .ok_or_else(|| format!("identifiant invalide : {id}"))?;
    let ok = |s: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
    };
    if ok(publisher) && ok(name) {
        Ok((publisher, name))
    } else {
        Err(format!("identifiant invalide : {id}"))
    }
}

fn open_vsx_metadata(id: &str) -> Result<serde_json::Value, String> {
    let (publisher, name) = open_vsx_parts(id)?;
    let url = format!("{OPEN_VSX}/api/{publisher}/{name}");
    let out = crate::spring::curl_site(&["--max-time", "30", &url], "open-vsx.org")?;
    serde_json::from_slice(&out.stdout).map_err(|e| format!("réponse d'Open VSX illisible : {e}"))
}

/// Fiche d'une extension sur Open VSX (nom affiché, description, version), JSON brut.
#[tauri::command]
pub async fn extension_open_vsx_info(id: String) -> CmdResult<String> {
    blocking(move || open_vsx_metadata(&id).map(|v| v.to_string())).await?
}

/// Taille maximale d'un README lu pour une fiche.
const README_MAX: usize = 512 * 1024;

/// Texte UTF-8 (lossy) des `README_MAX` premiers octets.
fn readme_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[..bytes.len().min(README_MAX)]).into_owned()
}

/// Fiche complète d'une extension d'Open VSX, lue avant de l'installer : métadonnées,
/// `package.json` (contributions, code) et README, en JSON. Seuls les fichiers servis par
/// Open VSX sont lus ; un manifeste ou un README illisible est laissé vide.
#[tauri::command]
pub async fn extension_open_vsx_details(id: String) -> CmdResult<String> {
    blocking(move || {
        let meta = open_vsx_metadata(&id)?;
        if let Some(e) = meta["error"].as_str() {
            return Err(format!("Open VSX : {e}"));
        }
        let file = |key: &str, max: usize| -> Option<Vec<u8>> {
            let url = meta["files"][key]
                .as_str()
                .filter(|u| u.starts_with(&format!("{OPEN_VSX}/")))?;
            let limit = max.to_string();
            crate::spring::curl_site(
                &["--max-time", "30", "--max-filesize", &limit, url],
                "open-vsx.org",
            )
            .ok()
            .map(|o| o.stdout)
        };
        let manifest = file("manifest", 2 * 1024 * 1024)
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
            .unwrap_or(serde_json::Value::Null);
        let readme = file("readme", README_MAX)
            .map(|b| readme_text(&b))
            .unwrap_or_default();
        Ok(serde_json::json!({ "meta": meta, "manifest": manifest, "readme": readme }).to_string())
    })
    .await?
}

/// README de l'extension installée `id` (`README.md`, `readme.md`…) ; vide s'il n'y en a pas.
#[tauri::command]
pub async fn extension_readme(id: String) -> CmdResult<String> {
    let root = root()?;
    blocking(move || readme_in(&root, &id)).await?
}

fn readme_in(root: &Path, id: &str) -> Result<String, String> {
    extension_id(&serde_json::json!({ "publisher": "x", "name": id }))?;
    let dir = root.join(id);
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Ok(String::new());
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| {
            matches!(
                n.to_lowercase().as_str(),
                "readme.md" | "readme.markdown" | "readme.txt" | "readme"
            )
        })
        .collect();
    // Markdown d'abord, puis par nom (résultat stable).
    names.sort_by_key(|n| (!n.to_lowercase().ends_with(".md"), n.clone()));
    match names.first() {
        Some(name) => std::fs::read(dir.join(name))
            .map(|b| readme_text(&b))
            .map_err(|e| format!("{name} : {e}")),
        None => Ok(String::new()),
    }
}

/// `s` encodé pour une URL : seuls les caractères non réservés (RFC 3986) restent tels quels.
fn url_encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

/// Adresse de recherche Open VSX : 30 résultats à partir de `offset`, dans la catégorie
/// `category` (« Themes », « Programming Languages »…) ; sans texte, les plus téléchargées.
fn open_vsx_search_url(query: &str, offset: u32, category: Option<&str>) -> Result<String, String> {
    let query: String = query.trim().chars().take(200).collect();
    let mut url = format!(
        "{OPEN_VSX}/api/-/search?query={}&size=30&offset={}&sortBy={}&sortOrder=desc",
        url_encode(&query),
        offset.min(10_000),
        if query.is_empty() {
            "downloadCount"
        } else {
            "relevance"
        }
    );
    if let Some(c) = category.map(str::trim).filter(|c| !c.is_empty()) {
        if c.len() > 40 || !c.chars().all(|ch| ch.is_ascii_alphabetic() || ch == ' ') {
            return Err(format!("catégorie invalide : {c}"));
        }
        url.push_str("&category=");
        url.push_str(&url_encode(c));
    }
    Ok(url)
}

/// Recherche sur Open VSX, 30 résultats à partir de `offset`, JSON brut.
#[tauri::command]
pub async fn extension_open_vsx_search(
    query: String,
    offset: u32,
    category: Option<String>,
) -> CmdResult<String> {
    blocking(move || {
        let url = open_vsx_search_url(&query, offset, category.as_deref())?;
        let out = crate::spring::curl_site(&["--max-time", "30", &url], "open-vsx.org")?;
        String::from_utf8(out.stdout).map_err(|e| format!("réponse d'Open VSX illisible : {e}"))
    })
    .await?
}

/// Télécharge la dernière version de `id` sur Open VSX et l'installe.
#[tauri::command]
pub async fn extension_install_open_vsx(id: String) -> CmdResult<String> {
    let root = root()?;
    blocking(move || {
        let meta = open_vsx_metadata(&id)?;
        let url = meta["files"]["download"]
            .as_str()
            .filter(|u| u.starts_with(&format!("{OPEN_VSX}/")))
            .ok_or_else(|| format!("{id} : pas de paquet téléchargeable sur Open VSX"))?
            .to_string();
        let limit = MAX_SIZE.to_string();
        let out = crate::spring::curl_site(
            &["--max-time", "300", "--max-filesize", &limit, &url],
            "open-vsx.org",
        )?;
        let installed = install(&out.stdout, &root)?;
        if installed != id.to_lowercase() {
            let _ = uninstall(&root, &installed);
            return Err(format!("Open VSX a renvoyé {installed} au lieu de {id}"));
        }
        set_source(&root, &installed, Some("open-vsx"));
        Ok(installed)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn adresse_de_recherche_open_vsx() {
        let url = open_vsx_search_url(" tokyo night ", 30, None).unwrap();
        assert!(
            url.ends_with("query=tokyo%20night&size=30&offset=30&sortBy=relevance&sortOrder=desc")
        );
        let url = open_vsx_search_url("", 0, Some("Programming Languages")).unwrap();
        assert!(url.contains("query=&size=30&offset=0&sortBy=downloadCount"));
        assert!(url.ends_with("&category=Programming%20Languages"));
        assert!(open_vsx_search_url("x", 0, Some("a&b=c")).is_err());
        assert!(
            !open_vsx_search_url("x", 0, Some(" "))
                .unwrap()
                .contains("category")
        );
    }

    #[test]
    fn readme_de_l_extension_installee() {
        let root = std::env::temp_dir().join(format!("atlas-ext-readme-{}", std::process::id()));
        std::fs::create_dir_all(root.join("acme.doc")).unwrap();
        std::fs::create_dir_all(root.join("acme.vide")).unwrap();
        std::fs::write(root.join("acme.doc/readme.txt"), "texte").unwrap();
        std::fs::write(root.join("acme.doc/README.md"), "# Doc").unwrap();
        assert_eq!(readme_in(&root, "acme.doc").unwrap(), "# Doc");
        assert_eq!(readme_in(&root, "acme.vide").unwrap(), "");
        assert_eq!(readme_in(&root, "acme.absente").unwrap(), "");
        assert!(readme_in(&root, "../acme").is_err());
        let big = "é".repeat(README_MAX);
        std::fs::write(root.join("acme.vide/README.md"), &big).unwrap();
        assert!(readme_in(&root, "acme.vide").unwrap().len() <= README_MAX + 3);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn composant_dans_son_dossier() {
        let root = std::env::temp_dir().join(format!("atlas-ext-comp-{}", std::process::id()));
        std::fs::create_dir_all(root.join("acme.hello/bin")).unwrap();
        std::fs::write(root.join("acme.hello/bin/hello.wasm"), b"\0asm").unwrap();
        assert!(component_in(&root, "acme.hello", "bin/hello.wasm").is_ok());
        for bad in [
            "../x.wasm",
            "/abs.wasm",
            "bin/hello.txt",
            "",
            "bin/../bin/hello.wasm",
        ] {
            assert!(component_in(&root, "acme.hello", bad).is_err(), "{bad}");
        }
        assert!(component_in(&root, "../acme", "bin/hello.wasm").is_err());
        assert!(component_in(&root, "acme.hello", "absent.wasm").is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    fn package(files: &[(&str, &str)]) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
            let o = zip::write::SimpleFileOptions::default();
            for (name, body) in files {
                z.start_file(*name, o).unwrap();
                z.write_all(body.as_bytes()).unwrap();
            }
            z.finish().unwrap();
        }
        buf
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atlas-ext-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn installs_atlas_package_and_updates_it() {
        let root = temp("atlas");
        let v1 = package(&[
            (
                ATLAS_MANIFEST,
                r#"{"publisher":"Acme","name":"night","version":"1.0.0"}"#,
            ),
            ("themes/night.json", "{}"),
        ]);
        assert_eq!(install(&v1, &root).unwrap(), "acme.night");
        assert!(root.join("acme.night/themes/night.json").is_file());

        let v2 = package(&[(
            ATLAS_MANIFEST,
            r#"{"publisher":"Acme","name":"night","version":"2.0.0"}"#,
        )]);
        install(&v2, &root).unwrap();
        assert!(!root.join("acme.night/themes/night.json").exists());
        let listed = list(&root);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].kind, Kind::Atlas);
        assert!(listed[0].manifest.contains("2.0.0"));

        uninstall(&root, "acme.night").unwrap();
        assert!(list(&root).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn provenance_retenue() {
        let root = temp("sources");
        std::fs::create_dir_all(&root).unwrap();
        set_source(&root, "a.b", Some("open-vsx"));
        assert_eq!(
            read_sources(&root).get("a.b").map(String::as_str),
            Some("open-vsx")
        );
        set_source(&root, "a.b", None);
        assert!(read_sources(&root).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn installs_vsix_without_its_envelope() {
        let root = temp("vsix");
        let vsix = package(&[
            ("[Content_Types].xml", "<Types/>"),
            ("extension.vsixmanifest", "<x/>"),
            (
                VSIX_MANIFEST,
                r#"{"publisher":"dracula-theme","name":"theme-dracula"}"#,
            ),
            ("extension/theme/dracula.json", "{}"),
        ]);
        assert_eq!(
            install(&vsix, &root).unwrap(),
            "dracula-theme.theme-dracula"
        );
        let dir = root.join("dracula-theme.theme-dracula");
        assert!(dir.join("package.json").is_file());
        assert!(dir.join("theme/dracula.json").is_file());
        assert!(!dir.join("extension.vsixmanifest").exists());
        assert_eq!(list(&root)[0].kind, Kind::Vsix);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_unsafe_packages() {
        let root = temp("unsafe");
        let bad_id = package(&[(ATLAS_MANIFEST, r#"{"publisher":"..","name":"x"}"#)]);
        assert!(install(&bad_id, &root).is_err());
        let slash = package(&[(ATLAS_MANIFEST, r#"{"publisher":"a/b","name":"x"}"#)]);
        assert!(install(&slash, &root).is_err());
        let escape = package(&[
            (ATLAS_MANIFEST, r#"{"publisher":"a","name":"x"}"#),
            ("../evil.txt", "x"),
        ]);
        assert!(install(&escape, &root).is_err());
        assert!(!root.join("a.x").exists());
        assert!(install(&package(&[("readme.md", "")]), &root).is_err());
        assert!(uninstall(&root, "../x").is_err());
        assert_eq!(url_encode("thème dark&x=1"), "th%C3%A8me%20dark%26x%3D1");
        assert!(open_vsx_parts("a.b").is_ok());
        assert!(open_vsx_parts("a/../b.c").is_err());
        assert!(open_vsx_parts("a.b?x=1").is_err());
        assert!(open_vsx_parts("nodot").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
