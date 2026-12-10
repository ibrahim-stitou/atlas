use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};

#[derive(Debug, thiserror::Error)]
pub enum ClaudeError {
    #[error(
        "Claude Code est introuvable. Installez-le (https://code.claude.com) puis connectez-vous avec `claude` et `/login`, ou définissez LUMEN_CLAUDE_PATH."
    )]
    NotInstalled,
    #[error("identifiant de session invalide")]
    InvalidSessionId,
    #[error("nom de modèle invalide (paramètre claude.model)")]
    InvalidModel,
    #[error("le processus Claude n'accepte plus de messages")]
    Closed,
    #[error("seuls les messages de contrôle peuvent être envoyés ainsi")]
    NotControl,
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PermissionMode {
    /// Claude Code demande l'autorisation ; l'hôte (Lumen) répond via le protocole de contrôle.
    #[default]
    Default,
    /// Claude modifie les fichiers sans demander.
    AcceptEdits,
    /// Claude analyse et propose un plan, sans rien modifier.
    Plan,
}

impl PermissionMode {
    fn as_flag(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::AcceptEdits => "acceptEdits",
            Self::Plan => "plan",
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeOptions {
    pub cwd: PathBuf,
    /// Reprend une session Claude Code existante (même conversation que dans le terminal).
    pub resume: Option<String>,
    #[serde(default)]
    pub permission_mode: PermissionMode,
    /// Modèle demandé (`--model`), alias ou identifiant ; absent = celui de Claude Code.
    #[serde(default)]
    pub model: Option<String>,
}

/// Ce que le processus Claude renvoie à l'interface.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ClaudeEvent {
    /// Un événement `stream-json` tel quel (system, stream_event, assistant, user, result…).
    Message {
        data: Value,
    },
    /// Une ligne d'erreur du CLI (authentification manquante, option invalide…).
    Stderr {
        line: String,
    },
    Exited {
        code: Option<i32>,
    },
}

pub struct ClaudeProcess {
    child: Child,
    stdin: Option<ChildStdin>,
}

/// Cherche le binaire `claude` : `LUMEN_CLAUDE_PATH`, puis le PATH
/// (sous Windows, une installation npm fournit `claude.cmd`).
pub fn resolve_binary() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("LUMEN_CLAUDE_PATH") {
        let p = PathBuf::from(p);
        return p.is_file().then_some(p);
    }
    let names: &[&str] = if cfg!(windows) {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .find(|p| p.is_file())
}

fn is_valid_model(model: &str) -> bool {
    model.len() <= 100
        && model.starts_with(|c: char| c.is_ascii_alphanumeric())
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '[' | ']'))
}

fn is_valid_session_id(id: &str) -> bool {
    id.len() <= 128
        && id.starts_with(|c: char| c.is_ascii_alphanumeric())
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

pub fn build_args(opts: &ClaudeOptions) -> Result<Vec<String>, ClaudeError> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-mode",
        opts.permission_mode.as_flag(),
        // Les demandes d'autorisation et le serveur MCP « lumen » passent par
        // le protocole de contrôle sur stdin/stdout : Lumen y répond.
        "--permission-prompt-tool",
        "stdio",
        // Outils du serveur MCP de Lumen : lecture seule (éditeur, diagnostics).
        "--allowedTools",
        "mcp__lumen",
    ]
    .map(String::from)
    .to_vec();
    if let Some(id) = &opts.resume {
        if !is_valid_session_id(id) {
            return Err(ClaudeError::InvalidSessionId);
        }
        args.extend(["--resume".into(), id.clone()]);
    }
    if let Some(model) = opts.model.as_deref().filter(|m| !m.is_empty()) {
        if !is_valid_model(model) {
            return Err(ClaudeError::InvalidModel);
        }
        args.extend(["--model".into(), model.to_string()]);
    }
    Ok(args)
}

impl ClaudeProcess {
    /// Lance `claude` dans le workspace. Chaque sortie est transmise à `on_event`.
    /// Doit être appelé depuis un runtime tokio.
    pub fn spawn(
        opts: &ClaudeOptions,
        on_event: impl Fn(ClaudeEvent) + Send + Sync + 'static,
    ) -> Result<Self, ClaudeError> {
        let bin = resolve_binary().ok_or(ClaudeError::NotInstalled)?;
        Self::spawn_with(&bin, &build_args(opts)?, &opts.cwd, on_event)
    }

    pub fn spawn_with(
        bin: &Path,
        args: &[String],
        cwd: &Path,
        on_event: impl Fn(ClaudeEvent) + Send + Sync + 'static,
    ) -> Result<Self, ClaudeError> {
        let mut cmd = Command::new(bin);
        cmd.args(args)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn()?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().expect("stdout piped");
        let stderr = child.stderr.take().expect("stderr piped");
        let on_event = std::sync::Arc::new(on_event);

        let out_cb = on_event.clone();
        let stdout_task = tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if line.trim().is_empty() {
                    continue;
                }
                match serde_json::from_str::<Value>(&line) {
                    Ok(data) => out_cb(ClaudeEvent::Message { data }),
                    Err(_) => out_cb(ClaudeEvent::Stderr { line }),
                }
            }
        });

        let err_cb = on_event.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                err_cb(ClaudeEvent::Stderr { line });
            }
            // stdout est terminé un peu après stderr : on attend la fin des messages
            // avant d'annoncer la sortie du processus.
            let _ = stdout_task.await;
            err_cb(ClaudeEvent::Exited { code: None });
        });

        Ok(Self { child, stdin })
    }

    /// Envoie un message utilisateur sous forme d'une ligne `stream-json`.
    pub async fn send(&mut self, text: &str) -> Result<(), ClaudeError> {
        self.send_json(&json!({
            "type": "user",
            "message": { "role": "user", "content": [{ "type": "text", "text": text }] }
        }))
        .await
    }

    /// Envoie un message de contrôle (`control_request` / `control_response`).
    pub async fn send_control(&mut self, message: &Value) -> Result<(), ClaudeError> {
        match message.get("type").and_then(Value::as_str) {
            Some("control_request" | "control_response") => self.send_json(message).await,
            _ => Err(ClaudeError::NotControl),
        }
    }

    async fn send_json(&mut self, line: &Value) -> Result<(), ClaudeError> {
        let stdin = self.stdin.as_mut().ok_or(ClaudeError::Closed)?;
        let mut bytes = serde_json::to_vec(line).expect("json valide");
        bytes.push(b'\n');
        stdin
            .write_all(&bytes)
            .await
            .map_err(|_| ClaudeError::Closed)?;
        stdin.flush().await.map_err(|_| ClaudeError::Closed)?;
        Ok(())
    }

    /// Ferme l'entrée (fin de conversation propre) puis arrête le processus.
    pub async fn stop(mut self) {
        drop(self.stdin.take());
        let wait = tokio::time::timeout(std::time::Duration::from_secs(3), self.child.wait());
        if wait.await.is_err() {
            let _ = self.child.kill().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_include_stream_json_and_permission_mode() {
        let opts = ClaudeOptions {
            cwd: ".".into(),
            resume: Some("1518b389-d60a-4916-beed-d78d3ec45276".into()),
            permission_mode: PermissionMode::AcceptEdits,
            model: None,
        };
        let args = build_args(&opts).unwrap().join(" ");
        assert!(args.contains("--input-format stream-json"));
        assert!(args.contains("--output-format stream-json"));
        assert!(args.contains("--permission-mode acceptEdits"));
        assert!(args.contains("--permission-prompt-tool stdio"));
        assert!(args.contains("--allowedTools mcp__lumen"));
        assert!(args.ends_with("--resume 1518b389-d60a-4916-beed-d78d3ec45276"));
    }

    #[test]
    fn passes_model_and_rejects_argument_injection() {
        let opts = ClaudeOptions {
            model: Some("claude-opus-5-5".into()),
            ..Default::default()
        };
        assert!(
            build_args(&opts)
                .unwrap()
                .join(" ")
                .ends_with("--model claude-opus-5-5")
        );
        let empty = ClaudeOptions {
            model: Some(String::new()),
            ..Default::default()
        };
        assert!(!build_args(&empty).unwrap().contains(&"--model".to_string()));
        for bad in ["--dangerously-skip-permissions", "opus sonnet", "a;b"] {
            let opts = ClaudeOptions {
                model: Some(bad.into()),
                ..Default::default()
            };
            assert!(
                matches!(build_args(&opts), Err(ClaudeError::InvalidModel)),
                "{bad}"
            );
        }
    }

    #[test]
    fn rejects_session_id_that_could_inject_arguments() {
        for bad in [
            "",
            "--dangerously-skip-permissions",
            "abc def",
            "a&calc",
            "x\"y",
        ] {
            let opts = ClaudeOptions {
                resume: Some(bad.into()),
                ..Default::default()
            };
            assert!(
                matches!(build_args(&opts), Err(ClaudeError::InvalidSessionId)),
                "{bad}"
            );
        }
    }
}
