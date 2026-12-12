//! Connexion de Claude Code.
//!
//! Atlas ne fait pas l'authentification lui-même : il lit l'état de Claude Code
//! (`claude auth status --json`), lance `claude auth login` / `logout`, et passe aux
//! processus Claude les variables d'environnement de la méthode choisie. Les secrets
//! (clé API Console, jeton longue durée, clés des fournisseurs cloud) sont rangés dans
//! le coffre du système et ne quittent ce module que dans l'environnement de `claude`.

use std::sync::RwLock;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::process::Command;

use crate::process::resolve_binary;

/// Méthode de connexion choisie dans Atlas.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    /// Connexion faite dans Claude Code (compte Claude ou Console) : Atlas n'ajoute rien.
    #[default]
    Subscription,
    /// Clé API de la Console Anthropic, passée dans `ANTHROPIC_API_KEY`.
    ApiKey,
    /// Jeton longue durée de `claude setup-token`, passé dans `CLAUDE_CODE_OAUTH_TOKEN`.
    Token,
    Bedrock,
    Vertex,
    Foundry,
}

impl Provider {
    /// Secret propre à la méthode, s'il y en a un.
    pub fn secret(self) -> Option<Secret> {
        match self {
            Self::Subscription | Self::Vertex => None,
            Self::ApiKey => Some(Secret::ApiKey),
            Self::Token => Some(Secret::OauthToken),
            Self::Bedrock => Some(Secret::BedrockToken),
            Self::Foundry => Some(Secret::FoundryKey),
        }
    }
}

/// Secrets rangés dans le coffre du système.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Secret {
    ApiKey,
    OauthToken,
    BedrockToken,
    FoundryKey,
}

impl Secret {
    fn account(self) -> &'static str {
        match self {
            Self::ApiKey => "claude.apiKey",
            Self::OauthToken => "claude.oauthToken",
            Self::BedrockToken => "claude.bedrockToken",
            Self::FoundryKey => "claude.foundryKey",
        }
    }

    fn env_var(self) -> &'static str {
        match self {
            Self::ApiKey => "ANTHROPIC_API_KEY",
            Self::OauthToken => "CLAUDE_CODE_OAUTH_TOKEN",
            Self::BedrockToken => "AWS_BEARER_TOKEN_BEDROCK",
            Self::FoundryKey => "ANTHROPIC_FOUNDRY_API_KEY",
        }
    }
}

const KEYRING_SERVICE: &str = "Atlas";
/// Service des secrets rangés quand l'application s'appelait Lumen : encore lus, jamais écrits.
const LEGACY_KEYRING_SERVICE: &str = "Lumen";

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("coffre du système indisponible : {0}")]
    Keyring(String),
    #[error("valeur vide")]
    Empty,
    #[error("valeur refusée : un seul mot, sans espace ni retour à la ligne")]
    Invalid,
}

fn entry(secret: Secret) -> Result<keyring::Entry, AuthError> {
    service_entry(KEYRING_SERVICE, secret)
}

fn service_entry(service: &str, secret: Secret) -> Result<keyring::Entry, AuthError> {
    keyring::Entry::new(service, secret.account()).map_err(|e| AuthError::Keyring(e.to_string()))
}

/// Range un secret dans le coffre du système (remplace le précédent).
pub fn set_secret(secret: Secret, value: &str) -> Result<(), AuthError> {
    let value = value.trim();
    if value.is_empty() {
        return Err(AuthError::Empty);
    }
    if value.len() > 4096 || value.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(AuthError::Invalid);
    }
    entry(secret)?
        .set_password(value)
        .map_err(|e| AuthError::Keyring(e.to_string()))
}

/// Retire un secret du coffre, y compris sa copie de l'époque Lumen ; sans effet s'il n'y est pas.
pub fn clear_secret(secret: Secret) -> Result<(), AuthError> {
    for service in [KEYRING_SERVICE, LEGACY_KEYRING_SERVICE] {
        match service_entry(service, secret)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(AuthError::Keyring(e.to_string())),
        }
    }
    Ok(())
}

/// Secret rangé par Atlas, sinon celui rangé par Lumen (ancien nom de l'application).
fn read_secret(secret: Secret) -> Option<String> {
    [KEYRING_SERVICE, LEGACY_KEYRING_SERVICE]
        .iter()
        .find_map(|service| service_entry(service, secret).ok()?.get_password().ok())
}

/// Vrai si le secret est rangé dans le coffre (sa valeur n'est jamais renvoyée).
pub fn has_secret(secret: Secret) -> bool {
    read_secret(secret).is_some()
}

/// Méthode de connexion et paramètres des fournisseurs cloud (sans secret).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct AuthConfig {
    pub provider: Provider,
    /// Région AWS (Bedrock) ou Google Cloud (Vertex).
    pub region: String,
    /// Projet Google Cloud (Vertex).
    pub project: String,
    /// Ressource Azure (Foundry).
    pub resource: String,
}

/// Variables d'environnement de la méthode, sans les secrets.
pub fn provider_env(config: &AuthConfig) -> Vec<(&'static str, String)> {
    let mut env = Vec::new();
    let mut put = |key: &'static str, value: &str| {
        let value = value.trim();
        if !value.is_empty() {
            env.push((key, value.to_string()));
        }
    };
    match config.provider {
        Provider::Subscription | Provider::ApiKey | Provider::Token => {}
        Provider::Bedrock => {
            put("CLAUDE_CODE_USE_BEDROCK", "1");
            put("AWS_REGION", &config.region);
        }
        Provider::Vertex => {
            put("CLAUDE_CODE_USE_VERTEX", "1");
            put("CLOUD_ML_REGION", &config.region);
            put("ANTHROPIC_VERTEX_PROJECT_ID", &config.project);
        }
        Provider::Foundry => {
            put("CLAUDE_CODE_USE_FOUNDRY", "1");
            put("ANTHROPIC_FOUNDRY_RESOURCE", &config.resource);
        }
    }
    env
}

/// Environnement ajouté à chaque processus `claude` lancé par Atlas.
static ENV: RwLock<Vec<(&'static str, String)>> = RwLock::new(Vec::new());

/// Applique une méthode de connexion aux prochains processus Claude.
/// Lit le secret de la méthode dans le coffre (absent : rien n'est ajouté).
pub fn configure(config: &AuthConfig) {
    let mut env = provider_env(config);
    if let Some(secret) = config.provider.secret()
        && let Some(value) = read_secret(secret)
    {
        env.push((secret.env_var(), value));
    }
    *ENV.write().unwrap_or_else(|e| e.into_inner()) = env;
}

/// Ajoute l'environnement de la méthode choisie à une commande `claude`.
pub fn apply_env(cmd: &mut Command) {
    for (key, value) in ENV.read().unwrap_or_else(|e| e.into_inner()).iter() {
        cmd.env(key, value);
    }
}

pub(crate) fn command(args: &[&str]) -> Option<Command> {
    let bin = resolve_binary()?;
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    apply_env(&mut cmd);
    Some(cmd)
}

/// État de connexion de Claude Code, tel que l'affiche Atlas.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub installed: bool,
    pub logged_in: bool,
    /// `claude.ai`, `console`, `api_key`, `oauth_token`, `third_party`…
    pub auth_method: Option<String>,
    /// `firstParty`, `bedrock`, `vertex`, `foundry`…
    pub api_provider: Option<String>,
    /// D'où vient la clé : `ANTHROPIC_API_KEY`, `apiKeyHelper`…
    pub api_key_source: Option<String>,
    pub email: Option<String>,
    pub org_name: Option<String>,
    /// `pro`, `max`, `team`, `enterprise`…
    pub subscription_type: Option<String>,
    pub login_expires_at: Option<String>,
    pub error: Option<String>,
}

/// Lit la sortie de `claude auth status --json`.
pub fn parse_status(json: &str) -> AuthStatus {
    let Ok(v) = serde_json::from_str::<Value>(json) else {
        return AuthStatus {
            installed: true,
            error: Some("réponse illisible de `claude auth status`".into()),
            ..Default::default()
        };
    };
    let text = |key: &str| {
        v.get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    AuthStatus {
        installed: true,
        logged_in: v.get("loggedIn").and_then(Value::as_bool).unwrap_or(false),
        auth_method: text("authMethod"),
        api_provider: text("apiProvider"),
        api_key_source: text("apiKeySource"),
        email: text("email"),
        org_name: text("orgName"),
        subscription_type: text("subscriptionType"),
        login_expires_at: text("loginExpiresAt"),
        error: None,
    }
}

const STATUS_TIMEOUT: Duration = Duration::from_secs(20);

pub async fn status() -> AuthStatus {
    let Some(mut cmd) = command(&["auth", "status", "--json"]) else {
        return AuthStatus::default();
    };
    match tokio::time::timeout(STATUS_TIMEOUT, cmd.output()).await {
        // Non connecté : code de sortie non nul, mais le JSON est bien là.
        Ok(Ok(out)) if !out.stdout.is_empty() => {
            parse_status(&String::from_utf8_lossy(&out.stdout))
        }
        Ok(Ok(out)) => AuthStatus {
            installed: true,
            error: Some(first_line(&String::from_utf8_lossy(&out.stderr))),
            ..Default::default()
        },
        Ok(Err(e)) => AuthStatus {
            installed: true,
            error: Some(e.to_string()),
            ..Default::default()
        },
        Err(_) => AuthStatus {
            installed: true,
            error: Some("`claude auth status` ne répond pas".into()),
            ..Default::default()
        },
    }
}

pub(crate) fn first_line(s: &str) -> String {
    s.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("erreur inconnue")
        .chars()
        .take(300)
        .collect()
}

/// Déconnecte le compte enregistré dans Claude Code.
pub async fn logout() -> Result<(), String> {
    let mut cmd = command(&["auth", "logout"]).ok_or("Claude Code est introuvable")?;
    let out = tokio::time::timeout(STATUS_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "`claude auth logout` ne répond pas".to_string())?
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(first_line(&String::from_utf8_lossy(&out.stderr)))
    }
}

/// Résultat de « Tester la connexion ».
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestReport {
    pub ok: bool,
    pub duration_ms: u64,
    pub model: Option<String>,
    pub message: String,
}

const TEST_TIMEOUT: Duration = Duration::from_secs(90);

/// Envoie une très courte requête (modèle rapide, sans outil ni réglage du projet).
pub async fn test_connection() -> TestReport {
    let started = Instant::now();
    let fail = |message: String| TestReport {
        ok: false,
        duration_ms: started.elapsed().as_millis() as u64,
        model: None,
        message,
    };
    let Some(mut cmd) = command(&[
        "-p",
        "--output-format",
        "json",
        "--model",
        "haiku",
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--no-session-persistence",
        "Reply with the single word OK.",
    ]) else {
        return fail("Claude Code est introuvable".into());
    };
    if let Some(dir) = dirs::home_dir() {
        cmd.current_dir(dir);
    }
    let out = match tokio::time::timeout(TEST_TIMEOUT, cmd.output()).await {
        Ok(Ok(out)) => out,
        Ok(Err(e)) => return fail(e.to_string()),
        Err(_) => return fail("pas de réponse après 90 s".into()),
    };
    let report = parse_test(&String::from_utf8_lossy(&out.stdout));
    match report {
        Some((ok, model, message)) => TestReport {
            ok,
            duration_ms: started.elapsed().as_millis() as u64,
            model,
            message,
        },
        None => fail(first_line(&String::from_utf8_lossy(&out.stderr))),
    }
}

/// Lit le `result` de `claude -p --output-format json` : (réussi, modèle, texte).
pub fn parse_test(stdout: &str) -> Option<(bool, Option<String>, String)> {
    let v: Value = serde_json::from_str(stdout.trim()).ok()?;
    let ok = !v.get("is_error").and_then(Value::as_bool).unwrap_or(true);
    let model = v
        .get("modelUsage")
        .and_then(Value::as_object)
        .and_then(|m| m.keys().next().cloned());
    let text = v.get("result").and_then(Value::as_str).unwrap_or_default();
    Some((
        ok,
        model,
        first_line(if text.is_empty() {
            "réponse vide"
        } else {
            text
        }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_logged_in_subscription() {
        let s = parse_status(
            r#"{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"a@b.c","orgName":"Org","subscriptionType":"pro","loginExpiresAt":"2027-01-03T12:33:32.925Z"}"#,
        );
        assert!(s.installed && s.logged_in);
        assert_eq!(s.auth_method.as_deref(), Some("claude.ai"));
        assert_eq!(s.subscription_type.as_deref(), Some("pro"));
        assert_eq!(s.api_key_source, None);
    }

    #[test]
    fn parses_logged_out_and_garbage() {
        let s =
            parse_status(r#"{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}"#);
        assert!(s.installed && !s.logged_in);
        let s = parse_status("oops");
        assert!(s.installed && !s.logged_in && s.error.is_some());
    }

    #[test]
    fn provider_env_skips_empty_values() {
        let env = provider_env(&AuthConfig {
            provider: Provider::Vertex,
            region: " us-east5 ".into(),
            project: "".into(),
            resource: "ignored".into(),
        });
        assert_eq!(
            env,
            vec![
                ("CLAUDE_CODE_USE_VERTEX", "1".to_string()),
                ("CLOUD_ML_REGION", "us-east5".to_string())
            ]
        );
        assert!(provider_env(&AuthConfig::default()).is_empty());
        assert_eq!(Provider::ApiKey.secret(), Some(Secret::ApiKey));
        assert_eq!(Provider::Vertex.secret(), None);
    }

    #[test]
    fn parses_test_result() {
        let (ok, model, text) = parse_test(
            r#"{"type":"result","is_error":false,"result":"OK","modelUsage":{"claude-haiku-5-5":{"costUSD":0.001}}}"#,
        )
        .unwrap();
        assert!(ok);
        assert_eq!(model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(text, "OK");
        let (ok, _, text) =
            parse_test(r#"{"is_error":true,"result":"Invalid API key · Please run /login"}"#)
                .unwrap();
        assert!(!ok);
        assert!(text.contains("Invalid API key"));
        assert!(parse_test("not json").is_none());
    }
}
