//! Plugins Claude Code apportés par les extensions (`contributes.claude.plugin`) : un dossier du
//! paquet au format des plugins de Claude Code (`.claude-plugin/plugin.json`, `commands/`,
//! `agents/`, `skills/`, `.mcp.json`, `hooks/hooks.json`). Atlas en montre le contenu avant de
//! l'accorder, puis le passe à chaque nouvelle session du panneau Claude (`--plugin-dir`).

use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::extensions::{extension_id, root};
use crate::{CmdResult, blocking};

/// Éléments listés par catégorie, au plus : un plugin démesuré reste lisible.
const MAX_ITEMS: usize = 200;

/// Serveur MCP du plugin : programme lancé (stdio) ou adresse (http, sse).
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct McpEntry {
    pub name: String,
    pub target: String,
}

/// Ce que le plugin ajoute à Claude Code.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudePlugin {
    /// Nom du plugin : préfixe de ses commandes (`/nom:commande`).
    pub name: String,
    pub description: String,
    pub commands: Vec<String>,
    pub agents: Vec<String>,
    pub skills: Vec<String>,
    pub mcp_servers: Vec<McpEntry>,
    /// Événements des hooks (`PreToolUse`, `SessionStart`…) : chacun lance un programme.
    pub hooks: Vec<String>,
    /// Autres éléments qui lancent des programmes : exécutables (`bin/`), serveurs de langage,
    /// moniteurs.
    pub programs: Vec<String>,
    /// Dossier absolu, à passer à `--plugin-dir`.
    pub dir: String,
}

/// Chemin relatif sans `..` ni racine.
fn relative(path: &str) -> Option<&Path> {
    let p = Path::new(path.trim_start_matches("./"));
    (!path.is_empty() && p.components().all(|c| matches!(c, Component::Normal(_)))).then_some(p)
}

/// Dossier du plugin `plugin` de l'extension `id`, qui doit exister et rester dans l'extension.
fn plugin_dir_in(root: &Path, id: &str, plugin: &str) -> Result<PathBuf, String> {
    extension_id(&serde_json::json!({ "publisher": "x", "name": id }))?;
    let rel = relative(plugin).ok_or_else(|| format!("dossier de plugin invalide : {plugin}"))?;
    let dir = root.join(id).join(rel);
    if dir.join(".claude-plugin/plugin.json").is_file() {
        Ok(dir)
    } else {
        Err(format!(
            "plugin introuvable : {plugin}/.claude-plugin/plugin.json"
        ))
    }
}

/// Un dossier passé à `--plugin-dir` doit être celui d'une extension installée.
pub fn check_plugin_dir(dir: &Path) -> CmdResult<()> {
    check_plugin_dir_in(&root()?, dir)
}

fn check_plugin_dir_in(root: &Path, dir: &Path) -> CmdResult<()> {
    let refused = || format!("plugin hors des extensions : {}", dir.display());
    let root = root.canonicalize().map_err(|_| refused())?;
    let dir = dir.canonicalize().map_err(|_| refused())?;
    if dir.starts_with(&root) && dir != root && dir.join(".claude-plugin/plugin.json").is_file() {
        Ok(())
    } else {
        Err(refused())
    }
}

fn read_json(path: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

/// `name:` de l'en-tête YAML d'un fichier Markdown, s'il y en a un.
fn front_name(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let mut lines = text.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    lines
        .take_while(|l| l.trim() != "---")
        .find_map(|l| l.strip_prefix("name:"))
        .map(|v| v.trim().trim_matches(['"', '\'']).to_string())
        .filter(|v| !v.is_empty())
}

/// Fichiers `.md` d'un dossier (et de ses sous-dossiers, qui préfixent le nom : `a:b`).
fn markdown_names(dir: &Path, prefix: &str, out: &mut Vec<String>, depth: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().into_owned();
        let path = e.path();
        if path.is_dir() && depth < 3 {
            markdown_names(&path, &format!("{prefix}{name}:"), out, depth + 1);
        } else if let Some(stem) = name.strip_suffix(".md") {
            out.push(format!("{prefix}{stem}"));
        }
    }
}

/// Chemins supplémentaires de `plugin.json` (`"commands": "./x"` ou `["./x", "./y"]`).
fn extra_paths(manifest: &Value, key: &str) -> Vec<PathBuf> {
    let list = match &manifest[key] {
        Value::String(s) => vec![s.as_str()],
        Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    };
    list.into_iter()
        .filter_map(relative)
        .map(Path::to_path_buf)
        .collect()
}

fn mcp_servers(servers: &Value, out: &mut Vec<McpEntry>) {
    let Some(map) = servers.get("mcpServers").unwrap_or(servers).as_object() else {
        return;
    };
    for (name, spec) in map {
        let target = spec["command"]
            .as_str()
            .or_else(|| spec["url"].as_str())
            .unwrap_or("?")
            .to_string();
        out.push(McpEntry {
            name: name.clone(),
            target,
        });
    }
}

fn hook_events(hooks: &Value, out: &mut Vec<String>) {
    if let Some(map) = hooks.get("hooks").unwrap_or(hooks).as_object() {
        out.extend(map.keys().cloned());
    }
}

/// Contenu du plugin rangé dans `dir`.
pub fn inventory(dir: &Path) -> Result<ClaudePlugin, String> {
    let manifest =
        read_json(&dir.join(".claude-plugin/plugin.json")).ok_or("plugin.json illisible")?;
    let name = manifest["name"]
        .as_str()
        .filter(|n| {
            !n.is_empty()
                && n.len() <= 64
                && n.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        })
        .ok_or("plugin.json : « name » manquant ou invalide")?
        .to_string();
    let mut plugin = ClaudePlugin {
        name,
        description: manifest["description"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        dir: dir.to_string_lossy().into_owned(),
        ..Default::default()
    };

    let mut command_dirs = vec![dir.join("commands")];
    command_dirs.extend(
        extra_paths(&manifest, "commands")
            .iter()
            .map(|p| dir.join(p)),
    );
    for d in command_dirs {
        if d.is_file() {
            if let Some(stem) = d.file_stem() {
                plugin.commands.push(stem.to_string_lossy().into_owned());
            }
        } else {
            markdown_names(&d, "", &mut plugin.commands, 0);
        }
    }

    let mut agent_dirs = vec![dir.join("agents")];
    agent_dirs.extend(extra_paths(&manifest, "agents").iter().map(|p| dir.join(p)));
    for d in agent_dirs {
        let files: Vec<PathBuf> = if d.is_file() {
            vec![d]
        } else {
            let mut names = Vec::new();
            markdown_names(&d, "", &mut names, 3);
            names.iter().map(|n| d.join(format!("{n}.md"))).collect()
        };
        for f in files {
            let stem = f.file_stem().map(|s| s.to_string_lossy().into_owned());
            if let Some(name) = front_name(&f).or(stem) {
                plugin.agents.push(name);
            }
        }
    }

    let mut skill_dirs = vec![dir.join("skills")];
    skill_dirs.extend(extra_paths(&manifest, "skills").iter().map(|p| dir.join(p)));
    for d in skill_dirs {
        let Ok(entries) = std::fs::read_dir(&d) else {
            continue;
        };
        let mut entries: Vec<_> = entries.flatten().map(|e| e.path()).collect();
        entries.sort();
        for s in entries {
            let file = s.join("SKILL.md");
            if file.is_file() {
                let folder = s.file_name().map(|n| n.to_string_lossy().into_owned());
                if let Some(name) = front_name(&file).or(folder) {
                    plugin.skills.push(name);
                }
            }
        }
    }

    if let Some(servers) = read_json(&dir.join(".mcp.json")) {
        mcp_servers(&servers, &mut plugin.mcp_servers);
    }
    match &manifest["mcpServers"] {
        Value::Object(_) => mcp_servers(&manifest["mcpServers"], &mut plugin.mcp_servers),
        other => {
            for p in extra_paths(&serde_json::json!({ "x": other }), "x") {
                if let Some(servers) = read_json(&dir.join(p)) {
                    mcp_servers(&servers, &mut plugin.mcp_servers);
                }
            }
        }
    }

    if let Some(hooks) = read_json(&dir.join("hooks/hooks.json")) {
        hook_events(&hooks, &mut plugin.hooks);
    }
    match &manifest["hooks"] {
        Value::Object(_) => hook_events(&manifest["hooks"], &mut plugin.hooks),
        other => {
            for p in extra_paths(&serde_json::json!({ "x": other }), "x") {
                if let Some(hooks) = read_json(&dir.join(p)) {
                    hook_events(&hooks, &mut plugin.hooks);
                }
            }
        }
    }

    if let Ok(entries) = std::fs::read_dir(dir.join("bin")) {
        let mut names: Vec<String> = entries
            .flatten()
            .filter(|e| e.path().is_file())
            .map(|e| format!("bin/{}", e.file_name().to_string_lossy()))
            .collect();
        names.sort();
        plugin.programs.extend(names);
    }
    if dir.join(".lsp.json").is_file() || !manifest["lspServers"].is_null() {
        plugin.programs.push("serveurs de langage".into());
    }
    if dir.join("monitors").is_dir() || !manifest["monitors"].is_null() {
        plugin.programs.push("moniteurs".into());
    }

    for list in [
        &mut plugin.commands,
        &mut plugin.agents,
        &mut plugin.skills,
        &mut plugin.hooks,
        &mut plugin.programs,
    ] {
        list.sort();
        list.dedup();
        list.truncate(MAX_ITEMS);
    }
    plugin.mcp_servers.dedup_by(|a, b| a.name == b.name);
    plugin.mcp_servers.truncate(MAX_ITEMS);
    Ok(plugin)
}

/// Contenu du plugin Claude Code de l'extension `id`, rangé dans son dossier `plugin`.
#[tauri::command]
pub async fn extension_claude_plugin(id: String, plugin: String) -> CmdResult<ClaudePlugin> {
    let root = root()?;
    blocking(move || inventory(&plugin_dir_in(&root, &id, &plugin)?)).await?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn contenu_d_un_plugin() {
        let root = std::env::temp_dir().join(format!("atlas-claude-plugin-{}", std::process::id()));
        let dir = root.join("acme.revue/claude");
        write(
            &dir.join(".claude-plugin/plugin.json"),
            r#"{ "name": "revue", "description": "Revue", "commands": "./extra/plan.md",
                "mcpServers": { "docs": { "url": "https://docs.example.com/mcp" } } }"#,
        );
        write(&dir.join("commands/todo.md"), "Liste les TODO");
        write(&dir.join("commands/git/log.md"), "Résume le journal");
        write(&dir.join("extra/plan.md"), "Plan");
        write(
            &dir.join("agents/relecteur.md"),
            "---\nname: relecteur-strict\ndescription: x\n---\nTu relis.",
        );
        write(&dir.join("agents/simple.md"), "Sans en-tête");
        write(
            &dir.join("skills/marqueurs/SKILL.md"),
            "---\nname: marqueurs\n---\n",
        );
        write(&dir.join("skills/vide/README.md"), "pas une compétence");
        write(
            &dir.join(".mcp.json"),
            r#"{ "mcpServers": { "base": { "command": "node", "args": ["s.js"] } } }"#,
        );
        write(
            &dir.join("hooks/hooks.json"),
            r#"{ "hooks": { "PostToolUse": [], "SessionStart": [] } }"#,
        );

        let p = inventory(&plugin_dir_in(&root, "acme.revue", "claude").unwrap()).unwrap();
        assert_eq!(p.name, "revue");
        assert_eq!(p.commands, ["git:log", "plan", "todo"]);
        assert_eq!(p.agents, ["relecteur-strict", "simple"]);
        assert_eq!(p.skills, ["marqueurs"]);
        assert_eq!(
            p.mcp_servers,
            [
                McpEntry {
                    name: "base".into(),
                    target: "node".into()
                },
                McpEntry {
                    name: "docs".into(),
                    target: "https://docs.example.com/mcp".into()
                },
            ]
        );
        assert_eq!(p.hooks, ["PostToolUse", "SessionStart"]);
        assert!(p.programs.is_empty());
        write(&dir.join("bin/outil"), "#!/bin/sh");
        write(&dir.join(".lsp.json"), "{}");
        let p = inventory(&dir).unwrap();
        assert_eq!(p.programs, ["bin/outil", "serveurs de langage"]);

        // Confinement : le dossier doit être dans l'extension, et dans les extensions installées.
        for bad in ["../x", "/abs", "", "claude/../../acme.autre"] {
            assert!(plugin_dir_in(&root, "acme.revue", bad).is_err(), "{bad}");
        }
        assert!(plugin_dir_in(&root, "../acme", "claude").is_err());
        assert!(check_plugin_dir_in(&root, &dir).is_ok());
        assert!(check_plugin_dir_in(&root, &root).is_err());
        assert!(check_plugin_dir_in(&root, &std::env::temp_dir()).is_err());
        assert!(check_plugin_dir_in(&root, &dir.join("commands")).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn plugin_sans_nom_refuse() {
        let dir = std::env::temp_dir().join(format!("atlas-claude-noname-{}", std::process::id()));
        write(
            &dir.join(".claude-plugin/plugin.json"),
            r#"{ "name": "a b" }"#,
        );
        assert!(inventory(&dir).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
