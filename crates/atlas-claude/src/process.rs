use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};

#[derive(Debug, thiserror::Error)]
pub enum ClaudeError {
    #[error(
        "Claude Code est introuvable. Installez-le (https://code.claude.com) puis connectez-vous avec `claude` et `/login`, ou définissez ATLAS_CLAUDE_PATH."
    )]
    NotInstalled,
    #[error("identifiant de session invalide")]
    InvalidSessionId,
    #[error("nom de modèle invalide (paramètre claude.model)")]
    InvalidModel,
    #[error("niveau d'effort invalide (low, medium, high, xhigh ou max)")]
    InvalidEffort,
    #[error("dossier de plugin invalide : chemin absolu attendu ({MAX_PLUGIN_DIRS} au plus)")]
    InvalidPluginDir,
    #[error("le processus Claude n'accepte plus de messages")]
    Closed,
    #[error("seuls les messages de contrôle peuvent être envoyés ainsi")]
    NotControl,
    #[error("image refusée : formats PNG, JPEG, GIF ou WebP de 5 Mo au plus")]
    InvalidImage,
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PermissionMode {
    /// Claude Code demande l'autorisation ; l'hôte (Atlas) répond via le protocole de contrôle.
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
    /// Effort de réflexion (`--effort`) ; absent = celui de Claude Code.
    #[serde(default)]
    pub effort: Option<String>,
    /// Plugins Claude Code apportés par les extensions d'Atlas (`--plugin-dir`, pour cette
    /// session seulement) : chemins absolus de dossiers.
    #[serde(default)]
    pub plugin_dirs: Vec<PathBuf>,
}

/// Nombre maximal de plugins d'extensions passés à une session.
pub const MAX_PLUGIN_DIRS: usize = 64;

/// Niveaux acceptés par `claude --effort`.
pub const EFFORT_LEVELS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];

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

/// Cherche le binaire `claude` : `ATLAS_CLAUDE_PATH`, puis le PATH
/// (sous Windows, une installation npm fournit `claude.cmd`).
pub fn resolve_binary() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("ATLAS_CLAUDE_PATH") {
        let p = PathBuf::from(p);
        return p.is_file().then_some(p);
    }
    let names: &[&str] = if cfg!(windows) {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    let path = std::env::var_os("PATH")?;
    let found = std::env::split_paths(&path)
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .find(|p| p.is_file())?;
    Some(native_behind_npm_shim(&found).unwrap_or(found))
}

/// `claude.cmd` d'une installation npm lance `node_modules/@anthropic-ai/claude-code/bin/claude.exe` :
/// on lance ce dernier directement. Arrêter le processus arrête alors vraiment Claude Code
/// (et pas seulement `cmd.exe`), et les arguments ne passent pas par l'invite de commandes.
fn native_behind_npm_shim(shim: &Path) -> Option<PathBuf> {
    if !shim
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd"))
    {
        return None;
    }
    let exe = shim
        .parent()?
        .join("node_modules/@anthropic-ai/claude-code/bin/claude.exe");
    exe.is_file().then_some(exe)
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
        // Les demandes d'autorisation et le serveur MCP « atlas » passent par
        // le protocole de contrôle sur stdin/stdout : Atlas y répond.
        "--permission-prompt-tool",
        "stdio",
        // Outils du serveur MCP d'Atlas : lecture seule (éditeur, diagnostics).
        "--allowedTools",
        "mcp__atlas",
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
    if let Some(effort) = opts.effort.as_deref().filter(|e| !e.is_empty()) {
        if !EFFORT_LEVELS.contains(&effort) {
            return Err(ClaudeError::InvalidEffort);
        }
        args.extend(["--effort".into(), effort.to_string()]);
    }
    if opts.plugin_dirs.len() > MAX_PLUGIN_DIRS {
        return Err(ClaudeError::InvalidPluginDir);
    }
    for dir in &opts.plugin_dirs {
        let text = dir.to_str().ok_or(ClaudeError::InvalidPluginDir)?;
        if !dir.is_absolute() || text.starts_with('-') || text.contains('\n') {
            return Err(ClaudeError::InvalidPluginDir);
        }
        args.extend(["--plugin-dir".into(), text.to_string()]);
    }
    Ok(args)
}

/// Tâche d'un processus d'assistance (hors conversation du panneau) : sans outils, sans
/// réglages ni serveurs MCP de l'utilisateur, avec une consigne système dédiée. Démarre
/// en ~0,5 s et répond en ~1 s avec un modèle rapide.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AssistKind {
    /// Suite du code au curseur (texte fantôme).
    Complete,
    /// Réécriture d'une sélection selon une consigne (Ctrl+K).
    Edit,
    /// Texte court : message de commit, titre…
    Write,
}

impl AssistKind {
    /// Consigne système : une ligne, sans caractère spécial pour l'invite de commandes Windows.
    fn system_prompt(self) -> &'static str {
        match self {
            Self::Complete => {
                "You are a code completion engine inside an editor. Each message is an independent request: ignore previous messages. Reply with ONLY the exact text to insert at the <CURSOR> marker, continuing the code naturally (at most about 10 lines). Never repeat text that is already before or after the cursor. No explanation, no markdown fences. Inside a comment, continue the comment text. If nothing useful fits, reply with exactly <NONE> and nothing else."
            }
            Self::Edit => {
                "You rewrite code inside an editor. Each message is an independent request: ignore previous messages. Apply the instruction to the code between <SELECTION> and </SELECTION> and reply with ONLY the full replacement for that selection, keeping its indentation style. No explanation, no markdown fences, no text outside the replacement."
            }
            Self::Write => {
                "You write short texts for a developer inside an editor. Each message is an independent request: ignore previous messages. Reply with ONLY the requested text, no preamble, no markdown fences."
            }
        }
    }
}

/// Image jointe à un message (base64, sans préfixe `data:`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachment {
    pub media_type: String,
    pub data: String,
}

/// Taille maximale d'une image encodée (base64), proche de la limite de l'API.
const MAX_IMAGE_BASE64: usize = 5 * 1024 * 1024 * 4 / 3;

impl ImageAttachment {
    fn validate(&self) -> Result<(), ClaudeError> {
        let known = matches!(
            self.media_type.as_str(),
            "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        );
        let base64 = self
            .data
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
        if known && base64 && !self.data.is_empty() && self.data.len() <= MAX_IMAGE_BASE64 {
            Ok(())
        } else {
            Err(ClaudeError::InvalidImage)
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistOptions {
    pub cwd: PathBuf,
    pub kind: AssistKind,
    /// Modèle (alias ou identifiant) ; absent = celui de Claude Code.
    #[serde(default)]
    pub model: Option<String>,
}

pub fn build_assist_args(opts: &AssistOptions) -> Result<Vec<String>, ClaudeError> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--no-session-persistence",
        "--system-prompt",
        opts.kind.system_prompt(),
    ]
    .map(String::from)
    .to_vec();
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
        // Outils de liste de tâches (TaskCreate / TaskUpdate), absents par défaut en mode
        // non interactif : le panneau d'Atlas affiche cette liste.
        Self::spawn_with(
            &bin,
            &build_args(opts)?,
            &opts.cwd,
            &[("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1")],
            on_event,
        )
    }

    /// Lance un processus d'assistance (complétion, réécriture, texte court).
    pub fn spawn_assist(
        opts: &AssistOptions,
        on_event: impl Fn(ClaudeEvent) + Send + Sync + 'static,
    ) -> Result<Self, ClaudeError> {
        let bin = resolve_binary().ok_or(ClaudeError::NotInstalled)?;
        Self::spawn_with(&bin, &build_assist_args(opts)?, &opts.cwd, &[], on_event)
    }

    pub fn spawn_with(
        bin: &Path,
        args: &[String],
        cwd: &Path,
        env: &[(&str, &str)],
        on_event: impl Fn(ClaudeEvent) + Send + Sync + 'static,
    ) -> Result<Self, ClaudeError> {
        let mut cmd = Command::new(bin);
        cmd.args(args)
            .envs(env.iter().copied())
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
        crate::auth::apply_env(&mut cmd);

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
        self.send_with_images(text, &[]).await
    }

    /// Message utilisateur avec des images (captures collées dans le panneau).
    pub async fn send_with_images(
        &mut self,
        text: &str,
        images: &[ImageAttachment],
    ) -> Result<(), ClaudeError> {
        let mut content: Vec<Value> = Vec::with_capacity(images.len() + 1);
        for image in images {
            image.validate()?;
            content.push(json!({
                "type": "image",
                "source": { "type": "base64", "media_type": image.media_type, "data": image.data }
            }));
        }
        content.push(json!({ "type": "text", "text": text }));
        self.send_json(&json!({
            "type": "user",
            "message": { "role": "user", "content": content }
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
            effort: None,
            plugin_dirs: Vec::new(),
        };
        let args = build_args(&opts).unwrap().join(" ");
        assert!(args.contains("--input-format stream-json"));
        assert!(args.contains("--output-format stream-json"));
        assert!(args.contains("--permission-mode acceptEdits"));
        assert!(args.contains("--permission-prompt-tool stdio"));
        assert!(args.contains("--allowedTools mcp__atlas"));
        assert!(args.ends_with("--resume 1518b389-d60a-4916-beed-d78d3ec45276"));
    }

    #[test]
    fn passes_extension_plugins() {
        let dir = std::env::temp_dir().join("atlas ext").join("claude");
        let opts = ClaudeOptions {
            plugin_dirs: vec![dir.clone(), dir.join("b")],
            ..Default::default()
        };
        let args = build_args(&opts).unwrap();
        let at = args.iter().position(|a| a == "--plugin-dir").unwrap();
        assert_eq!(args[at + 1], dir.to_str().unwrap());
        assert_eq!(args.iter().filter(|a| *a == "--plugin-dir").count(), 2);
        for bad in ["relatif/claude", "-x"] {
            let opts = ClaudeOptions {
                plugin_dirs: vec![bad.into()],
                ..Default::default()
            };
            assert!(matches!(
                build_args(&opts),
                Err(ClaudeError::InvalidPluginDir)
            ));
        }
        let many = ClaudeOptions {
            plugin_dirs: vec![dir; MAX_PLUGIN_DIRS + 1],
            ..Default::default()
        };
        assert!(matches!(
            build_args(&many),
            Err(ClaudeError::InvalidPluginDir)
        ));
    }

    #[test]
    fn passes_effort_and_rejects_unknown_levels() {
        let opts = ClaudeOptions {
            effort: Some("xhigh".into()),
            ..Default::default()
        };
        assert!(
            build_args(&opts)
                .unwrap()
                .join(" ")
                .ends_with("--effort xhigh")
        );
        for bad in ["ultra", "--model", "high max"] {
            let opts = ClaudeOptions {
                effort: Some(bad.into()),
                ..Default::default()
            };
            assert!(matches!(build_args(&opts), Err(ClaudeError::InvalidEffort)));
        }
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
    fn validates_images() {
        let image = |media_type: &str, data: &str| ImageAttachment {
            media_type: media_type.into(),
            data: data.into(),
        };
        assert!(image("image/png", "iVBORw0KGgo=").validate().is_ok());
        assert!(image("image/svg+xml", "PHN2Zz4=").validate().is_err());
        assert!(
            image("image/png", "data:image/png;base64,xx")
                .validate()
                .is_err()
        );
        assert!(image("image/png", "").validate().is_err());
    }

    #[test]
    fn prefers_native_binary_behind_npm_shim() {
        let dir = std::env::temp_dir().join(format!("atlas-shim-{}", std::process::id()));
        let bin = dir.join("node_modules/@anthropic-ai/claude-code/bin");
        std::fs::create_dir_all(&bin).unwrap();
        let shim = dir.join("claude.cmd");
        std::fs::write(&shim, "@echo off").unwrap();
        assert_eq!(native_behind_npm_shim(&shim), None);
        std::fs::write(bin.join("claude.exe"), "").unwrap();
        assert_eq!(native_behind_npm_shim(&shim), Some(bin.join("claude.exe")));
        assert_eq!(native_behind_npm_shim(&dir.join("claude.exe")), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn assist_runs_without_tools_settings_or_mcp() {
        let opts = AssistOptions {
            cwd: PathBuf::from("."),
            kind: AssistKind::Complete,
            model: Some("haiku".into()),
        };
        let args = build_assist_args(&opts).unwrap();
        let after = |flag: &str| args[args.iter().position(|a| a == flag).unwrap() + 1].clone();
        assert_eq!(after("--tools"), "");
        assert_eq!(after("--setting-sources"), "");
        assert_eq!(after("--model"), "haiku");
        assert!(args.contains(&"--strict-mcp-config".to_string()));
        assert!(args.contains(&"--no-session-persistence".to_string()));
        for kind in [AssistKind::Complete, AssistKind::Edit, AssistKind::Write] {
            let prompt = kind.system_prompt();
            // Passée en argument via claude.cmd : une ligne, sans % ni guillemet.
            assert!(!prompt.contains(['\n', '\r', '%', '"']), "{kind:?}");
        }
        let bad = AssistOptions {
            model: Some("--dangerously-skip-permissions".into()),
            ..opts
        };
        assert!(matches!(
            build_assist_args(&bad),
            Err(ClaudeError::InvalidModel)
        ));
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
