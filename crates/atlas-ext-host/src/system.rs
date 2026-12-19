//! Accès au système pour les extensions (lot 4) : réseau par `curl`, programmes sans shell, secrets
//! dans le coffre du système. Les droits sont vérifiés avant, dans `lib.rs`.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Durée maximale d'une requête réseau ou d'un programme.
pub const RUN_LIMIT: Duration = Duration::from_secs(30);
const BODY_LIMIT: u64 = 10 * 1024 * 1024;
const OUTPUT_LIMIT: u64 = 1024 * 1024;

/// Hôte d'une URL HTTPS (minuscules, sans port) ; refusée si ce n'est pas du HTTPS ou si elle porte
/// des identifiants.
pub fn https_host(url: &str) -> Result<String, String> {
    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| format!("adresse refusée (HTTPS seulement) : {url}"))?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.contains('@') || authority.is_empty() {
        return Err(format!("adresse refusée : {url}"));
    }
    let host = match authority.rsplit_once(':') {
        Some((h, port)) if port.chars().all(|c| c.is_ascii_digit()) => h,
        _ => authority,
    };
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err(format!("adresse refusée : {url}"));
    }
    Ok(host.to_ascii_lowercase())
}

/// Le domaine `host` est-il accordé (`net:<domaine>`, sous-domaines compris) ?
pub fn domain_allowed(permissions: &[String], host: &str) -> bool {
    permissions.iter().any(|p| {
        p.strip_prefix("net:")
            .is_some_and(|d| host == d || host.ends_with(&format!(".{d}")))
    })
}

/// Programme de ce nom dans le PATH (sous Windows : `.exe`, `.cmd`, `.bat`, `.com`).
pub fn find_program(name: &str) -> Option<PathBuf> {
    let exts: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ".com"]
    } else {
        &[""]
    };
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .flat_map(|dir| exts.iter().map(move |e| dir.join(format!("{name}{e}"))))
        .find(|p| p.is_file())
}

/// Nom de programme simple (sans chemin ni extension douteuse).
pub fn valid_program(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c))
        && !name.starts_with('.')
}

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

pub struct Output {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

/// Lance `cmd`, écrit `input` sur son entrée, lit ses sorties (bornées) ; arrêté après `RUN_LIMIT`.
fn run(mut cmd: Command, input: Option<Vec<u8>>, limit: u64) -> Result<Output, String> {
    no_window(&mut cmd);
    cmd.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    if let (Some(data), Some(mut stdin)) = (input, child.stdin.take()) {
        std::thread::spawn(move || {
            let _ = std::io::Write::write_all(&mut stdin, &data);
        });
    }
    let read = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut out = Vec::new();
            if let Some(pipe) = pipe {
                let _ = pipe.take(limit).read_to_end(&mut out);
            }
            out
        })
    };
    let stdout = read(
        child
            .stdout
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let stderr = read(
        child
            .stderr
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let started = Instant::now();
    let code = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status.code(),
            None if started.elapsed() > RUN_LIMIT => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    Ok(Output {
        code,
        stdout: stdout.join().unwrap_or_default(),
        stderr: stderr.join().unwrap_or_default(),
    })
}

/// Programme `program` (déjà accordé) avec `args`, dans `cwd`.
pub fn run_program(program: &str, args: &[String], cwd: &Path) -> Result<Output, String> {
    let path = find_program(program).ok_or_else(|| format!("« {program} » est introuvable"))?;
    let mut cmd = Command::new(path);
    cmd.args(args).current_dir(cwd);
    run(cmd, None, OUTPUT_LIMIT).map_err(|e| format!("{program} : {e}"))
}

pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

fn header_ok(s: &str) -> bool {
    !s.chars().any(|c| c == '\r' || c == '\n' || c == '\0')
}

/// Requête HTTPS par `curl` (déjà autorisée), sans suivre les redirections.
pub fn fetch(
    method: &str,
    url: &str,
    headers: &[(String, String)],
    body: Option<Vec<u8>>,
) -> Result<Response, String> {
    let method = method.to_ascii_uppercase();
    if !method.chars().all(|c| c.is_ascii_uppercase()) || method.is_empty() {
        return Err(format!("méthode refusée : {method}"));
    }
    if !header_ok(url) {
        return Err("adresse refusée".into());
    }
    let curl = find_program("curl").ok_or("« curl » est introuvable")?;
    let mut cmd = Command::new(curl);
    cmd.args(["-sS", "-i", "--proto", "=https", "--max-time", "30"])
        .args(["--max-filesize", &BODY_LIMIT.to_string(), "-X", &method]);
    #[cfg(windows)]
    cmd.arg("--ssl-revoke-best-effort");
    for (k, v) in headers {
        if k.is_empty() || !header_ok(k) || !header_ok(v) || k.contains(':') {
            return Err(format!("en-tête refusé : {k}"));
        }
        cmd.arg("-H").arg(format!("{k}: {v}"));
    }
    if body.is_some() {
        cmd.args(["--data-binary", "@-"]);
    }
    // `--` : l'adresse ne peut pas passer pour une option.
    cmd.arg("--").arg(url);
    let out = run(cmd, body, BODY_LIMIT + 64 * 1024)?;
    if out.code != Some(0) {
        let e = String::from_utf8_lossy(&out.stderr);
        return Err(format!("{url} : {}", e.trim()));
    }
    parse_response(&out.stdout).ok_or_else(|| format!("{url} : réponse illisible"))
}

/// Réponse brute de `curl -i` : blocs d'en-têtes (les `1xx` sont sautés), puis le corps.
pub fn parse_response(raw: &[u8]) -> Option<Response> {
    let mut rest = raw;
    loop {
        let end = rest.windows(4).position(|w| w == b"\r\n\r\n")?;
        let head = String::from_utf8_lossy(&rest[..end]).to_string();
        rest = &rest[end + 4..];
        let mut lines = head.lines();
        let status: u16 = lines.next()?.split_whitespace().nth(1)?.parse().ok()?;
        if (100..200).contains(&status) {
            continue;
        }
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
            .collect();
        return Some(Response {
            status,
            headers,
            body: rest.to_vec(),
        });
    }
}

const SECRETS_SERVICE: &str = "Atlas extensions";

pub fn valid_secret_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

fn secret_entry(extension: &str, key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SECRETS_SERVICE, &format!("{extension}/{key}")).map_err(|e| e.to_string())
}

pub fn secret_get(extension: &str, key: &str) -> Result<Option<String>, String> {
    match secret_entry(extension, key)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn secret_set(extension: &str, key: &str, value: &str) -> Result<(), String> {
    if value.len() > 4096 {
        return Err("secret trop long (4 096 octets au plus)".into());
    }
    secret_entry(extension, key)?
        .set_password(value)
        .map_err(|e| e.to_string())
}

pub fn secret_delete(extension: &str, key: &str) -> Result<(), String> {
    match secret_entry(extension, key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresses_et_domaines() {
        assert_eq!(
            https_host("https://API.github.com/zen").unwrap(),
            "api.github.com"
        );
        assert_eq!(https_host("https://a.b:8443?x").unwrap(), "a.b");
        for bad in [
            "http://a.b/",
            "https://u:p@a.b/",
            "https://",
            "ftp://a.b",
            "https://a b/",
        ] {
            assert!(https_host(bad).is_err(), "{bad}");
        }
        let granted = vec!["net:github.com".to_string(), "workspace:read".to_string()];
        assert!(domain_allowed(&granted, "github.com"));
        assert!(domain_allowed(&granted, "api.github.com"));
        assert!(!domain_allowed(&granted, "evilgithub.com"));
        assert!(!domain_allowed(&granted, "github.com.evil.io"));
    }

    #[test]
    fn programmes_et_cles() {
        assert!(valid_program("git") && valid_program("clang-format") && valid_program("g++"));
        for bad in ["", "../git", "C:\\git", "/usr/bin/git", ".hidden", "a b"] {
            assert!(!valid_program(bad), "{bad}");
        }
        assert!(valid_secret_key("token") && !valid_secret_key("a/b") && !valid_secret_key(""));
    }

    #[test]
    fn reponse_de_curl() {
        let raw = b"HTTP/1.1 100 Continue\r\n\r\nHTTP/2 200\r\nContent-Type: text/plain\r\nX-A: b: c\r\n\r\nbonjour\r\n\r\nfin";
        let r = parse_response(raw).unwrap();
        assert_eq!(r.status, 200);
        assert_eq!(r.headers[0], ("content-type".into(), "text/plain".into()));
        assert_eq!(r.headers[1].1, "b: c");
        assert_eq!(r.body, b"bonjour\r\n\r\nfin");
        assert!(parse_response(b"pas http").is_none());
    }

    #[test]
    fn programme_lance_sans_shell() {
        // `rustc` est là où ces tests tournent.
        let dir = std::env::temp_dir();
        let out = run_program("rustc", &["--version".into()], &dir).unwrap();
        assert_eq!(out.code, Some(0));
        assert!(String::from_utf8_lossy(&out.stdout).starts_with("rustc "));
        assert!(run_program("programme-introuvable-atlas", &[], &dir).is_err());
    }
}
