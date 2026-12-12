//! Serveurs MCP de Claude Code : ajout et retrait par `claude mcp add|remove`, dans le
//! dossier du projet (portées local et project) ou pour l'utilisateur. L'état, l'activation
//! et la reconnexion passent par le protocole de contrôle de la session (côté interface).

use std::path::Path;
use std::time::Duration;

use serde::Deserialize;

use crate::auth::{command, first_line};

const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerSpec {
    pub name: String,
    /// `local` (vous, ce projet), `project` (`.mcp.json`, partagé) ou `user` (tous vos projets).
    pub scope: String,
    /// `stdio`, `http` ou `sse`.
    pub transport: String,
    /// Commande (stdio) ou URL (http, sse).
    pub target: String,
    #[serde(default)]
    pub args: Vec<String>,
}

fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

fn valid_scope(scope: &str) -> bool {
    matches!(scope, "local" | "project" | "user")
}

/// Arguments de `claude mcp add`, validés (pas d'option glissée dans un nom ou une URL).
pub fn add_args(spec: &McpServerSpec) -> Result<Vec<String>, String> {
    if !valid_name(&spec.name) {
        return Err("nom invalide : lettres, chiffres, « - », « _ » ou « . »".into());
    }
    if !valid_scope(&spec.scope) {
        return Err("portée invalide".into());
    }
    let target = spec.target.trim();
    let mut args: Vec<String> = ["mcp", "add", "--scope", &spec.scope]
        .map(String::from)
        .to_vec();
    match spec.transport.as_str() {
        "http" | "sse" => {
            if !(target.starts_with("https://") || target.starts_with("http://"))
                || target.contains(char::is_whitespace)
            {
                return Err("adresse invalide : http:// ou https://".into());
            }
            args.extend([
                "--transport".into(),
                spec.transport.clone(),
                spec.name.clone(),
                target.into(),
            ]);
        }
        "stdio" => {
            if target.is_empty() || target.starts_with('-') {
                return Err("commande invalide".into());
            }
            args.extend([spec.name.clone(), "--".into(), target.into()]);
            args.extend(spec.args.iter().filter(|a| !a.is_empty()).cloned());
        }
        _ => return Err("transport invalide : stdio, http ou sse".into()),
    }
    Ok(args)
}

async fn run(cwd: &Path, args: &[String]) -> Result<String, String> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let mut cmd = command(&refs).ok_or("Claude Code est introuvable")?;
    cmd.current_dir(cwd);
    let out = tokio::time::timeout(TIMEOUT, cmd.output())
        .await
        .map_err(|_| "`claude mcp` ne répond pas".to_string())?
        .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if out.status.success() {
        Ok(stdout)
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr);
        Err(first_line(if stderr.trim().is_empty() {
            &stdout
        } else {
            &stderr
        }))
    }
}

/// Ajoute un serveur ; renvoie le message de Claude Code.
pub async fn add(cwd: &Path, spec: &McpServerSpec) -> Result<String, String> {
    run(cwd, &add_args(spec)?).await
}

/// Retire un serveur de la portée donnée.
pub async fn remove(cwd: &Path, name: &str, scope: &str) -> Result<String, String> {
    if !valid_name(name) || !valid_scope(scope) {
        return Err("serveur ou portée invalide".into());
    }
    let args = ["mcp", "remove", "--scope", scope, name].map(String::from);
    run(cwd, &args).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(transport: &str, target: &str, args: &[&str]) -> McpServerSpec {
        McpServerSpec {
            name: "docs".into(),
            scope: "project".into(),
            transport: transport.into(),
            target: target.into(),
            args: args.iter().map(|a| a.to_string()).collect(),
        }
    }

    #[test]
    fn builds_stdio_and_http_commands() {
        assert_eq!(
            add_args(&spec(
                "stdio",
                "npx",
                &["-y", "@modelcontextprotocol/server-memory"]
            ))
            .unwrap()
            .join(" "),
            "mcp add --scope project docs -- npx -y @modelcontextprotocol/server-memory"
        );
        assert_eq!(
            add_args(&spec("http", "https://example.com/mcp", &[]))
                .unwrap()
                .join(" "),
            "mcp add --scope project --transport http docs https://example.com/mcp"
        );
    }

    #[test]
    fn rejects_injection() {
        assert!(add_args(&spec("http", "--scope user", &[])).is_err());
        assert!(add_args(&spec("stdio", "--help", &[])).is_err());
        assert!(add_args(&spec("ws", "x", &[])).is_err());
        let mut bad = spec("stdio", "npx", &[]);
        bad.name = "--scope".into();
        assert!(add_args(&bad).is_err());
        bad.name = "ok".into();
        bad.scope = "global".into();
        assert!(add_args(&bad).is_err());
    }
}
