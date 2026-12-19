//! Nouveau projet Spring Boot depuis start.spring.io (Spring Initializr).

use std::path::{Path, PathBuf};
use std::process::Command;

use crate::{CmdResult, err};

const INITIALIZR: &str = "https://start.spring.io";

/// `curl` avec ses arguments, sans fenêtre de console sous Windows.
fn curl(args: &[&str]) -> Result<std::process::Output, String> {
    curl_site(args, "start.spring.io")
}

/// Lance `curl` (échec sur une réponse HTTP d'erreur) ; `site` sert aux messages d'erreur.
pub(crate) fn curl_site(args: &[&str], site: &str) -> Result<std::process::Output, String> {
    let program = atlas_lsp::install::find_tool("curl")
        .ok_or(format!("« curl » est introuvable pour joindre {site}"))?;
    let mut cmd = Command::new(program);
    cmd.args(["-fsSL", "--retry", "2", "--max-time", "120"])
        .args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
        // Comme les navigateurs : la révocation du certificat est vérifiée, sauf si
        // le serveur de révocation est injoignable (Schannel refuserait alors tout).
        cmd.arg("--ssl-revoke-best-effort");
    }
    let out = cmd.output().map_err(err)?;
    if !out.status.success() {
        return Err(format!(
            "{site} injoignable : {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(out)
}

/// Catalogue d'Initializr (versions de Spring Boot et de Java, dépendances), en JSON.
#[tauri::command]
pub async fn spring_metadata() -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = curl(&[
            "-H",
            "Accept: application/vnd.initializr.v2.2+json",
            INITIALIZR,
        ])?;
        String::from_utf8(out.stdout).map_err(err)
    })
    .await
    .map_err(err)?
}

/// Paramètres de requête sûrs : lettres, chiffres et `=&.,_-:%+`.
fn safe_query(query: &str) -> bool {
    !query.is_empty()
        && query
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "=&.,_-:%+".contains(c))
}

/// Extrait l'archive dans `dest` (qui ne doit pas exister) ; les chemins sortant du dossier sont refusés.
pub fn extract(zip_bytes: &[u8], dest: &Path) -> Result<(), String> {
    if dest.exists() {
        return Err(format!("le dossier {} existe déjà", dest.display()));
    }
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).map_err(err)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(err)?;
        let Some(rel) = entry.enclosed_name() else {
            return Err(format!("chemin refusé dans l'archive : {}", entry.name()));
        };
        let path = dest.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&path).map_err(err)?;
            continue;
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(err)?;
        }
        let mut file = std::fs::File::create(&path).map_err(err)?;
        std::io::copy(&mut entry, &mut file).map_err(err)?;
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode));
        }
    }
    Ok(())
}

/// Télécharge le projet décrit par `query` et l'extrait dans `parent/name` ; renvoie ce dossier.
#[tauri::command]
pub async fn spring_create(query: String, parent: PathBuf, name: String) -> CmdResult<String> {
    if !safe_query(&query) {
        return Err("paramètres de projet invalides".into());
    }
    if name.is_empty()
        || name.starts_with('.')
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c))
    {
        return Err("nom de projet invalide (lettres, chiffres, « - », « _ », « . »)".into());
    }
    let dest = parent.join(&name);
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("{INITIALIZR}/starter.zip?{query}");
        let out = curl(&[&url])?;
        extract(&out.stdout, &dest)?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
    .map_err(err)?
}

/// Propriété de configuration décrite par les métadonnées Spring Boot d'un jar.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct SpringProperty {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub r#type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", rename = "default")]
    pub default_value: Option<String>,
    /// Valeurs proposées (`hints`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub deprecated: bool,
}

/// Propriétés d'un fichier de métadonnées (`properties` et `hints`).
pub fn parse_metadata(json: &str, out: &mut std::collections::BTreeMap<String, SpringProperty>) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
        return;
    };
    let text = |x: &serde_json::Value| match x {
        serde_json::Value::Null => None,
        serde_json::Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    };
    for p in v["properties"].as_array().into_iter().flatten() {
        let Some(name) = p["name"].as_str() else {
            continue;
        };
        out.entry(name.to_string())
            .or_insert_with(|| SpringProperty {
                name: name.to_string(),
                r#type: p["type"].as_str().map(str::to_string),
                description: p["description"].as_str().map(str::to_string),
                default_value: text(&p["defaultValue"]),
                values: Vec::new(),
                deprecated: p["deprecated"].as_bool().unwrap_or(false)
                    || p.get("deprecation").is_some(),
            });
    }
    for h in v["hints"].as_array().into_iter().flatten() {
        let Some(prop) = h["name"].as_str().and_then(|n| out.get_mut(n)) else {
            continue;
        };
        for value in h["values"].as_array().into_iter().flatten() {
            if let Some(t) = text(&value["value"])
                && !prop.values.contains(&t)
            {
                prop.values.push(t);
            }
        }
    }
}

/// Métadonnées de configuration des jar du classpath du projet.
#[tauri::command]
pub async fn spring_properties(jars: Vec<PathBuf>) -> CmdResult<Vec<SpringProperty>> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = std::collections::BTreeMap::new();
        for jar in jars
            .iter()
            .filter(|j| j.extension().is_some_and(|e| e == "jar"))
        {
            let Ok(file) = std::fs::File::open(jar) else {
                continue;
            };
            let Ok(mut archive) = zip::ZipArchive::new(std::io::BufReader::new(file)) else {
                continue;
            };
            for name in [
                "META-INF/spring-configuration-metadata.json",
                "META-INF/additional-spring-configuration-metadata.json",
            ] {
                if let Ok(mut entry) = archive.by_name(name) {
                    let mut text = String::new();
                    if std::io::Read::read_to_string(&mut entry, &mut text).is_ok() {
                        parse_metadata(&text, &mut out);
                    }
                }
            }
        }
        Ok(out.into_values().collect())
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn reads_spring_metadata() {
        let mut out = std::collections::BTreeMap::new();
        parse_metadata(
            r#"{"properties":[
                {"name":"server.port","type":"java.lang.Integer","description":"Server HTTP port.","defaultValue":8080},
                {"name":"spring.jpa.open-in-view","type":"java.lang.Boolean","defaultValue":true,"deprecation":{}}],
              "hints":[{"name":"server.port","values":[{"value":8080},{"value":"0"}]}]}"#,
            &mut out,
        );
        let port = &out["server.port"];
        assert_eq!(port.default_value.as_deref(), Some("8080"));
        assert_eq!(port.values, ["8080", "0"]);
        assert!(out["spring.jpa.open-in-view"].deprecated);
        parse_metadata("pas du json", &mut out);
        assert_eq!(out.len(), 2);
    }

    #[test]
    fn queries_are_filtered() {
        assert!(safe_query(
            "type=maven-project&groupId=com.example&dependencies=web,data-jpa"
        ));
        assert!(!safe_query("a=b c"));
        assert!(!safe_query("a=b#c"));
        assert!(!safe_query(""));
    }

    #[test]
    fn extracts_without_escaping() {
        let mut buf = Vec::new();
        {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
            let o = zip::write::SimpleFileOptions::default();
            z.start_file("pom.xml", o).unwrap();
            z.write_all(b"<project/>").unwrap();
            z.start_file("src/main/java/App.java", o).unwrap();
            z.write_all(b"class App {}").unwrap();
            z.finish().unwrap();
        }
        let dir = std::env::temp_dir().join(format!("atlas-spring-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        extract(&buf, &dir.join("demo")).unwrap();
        assert!(dir.join("demo/src/main/java/App.java").is_file());
        assert!(
            extract(&buf, &dir.join("demo")).is_err(),
            "dossier existant"
        );

        let mut evil = Vec::new();
        {
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut evil));
            z.start_file("../evil.txt", zip::write::SimpleFileOptions::default())
                .unwrap();
            z.finish().unwrap();
        }
        assert!(extract(&evil, &dir.join("evil")).is_err());
        assert!(!dir.join("evil.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
