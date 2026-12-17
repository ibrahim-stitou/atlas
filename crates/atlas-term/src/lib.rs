//! Terminal intégré : un vrai pseudo-terminal (ConPTY sous Windows, PTY Unix ailleurs).

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

#[derive(Debug, thiserror::Error)]
#[error("terminal : {0}")]
pub struct TermError(String);

fn term_err(e: impl std::fmt::Display) -> TermError {
    TermError(e.to_string())
}

pub struct Terminal {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    /// Processus du shell : à la fermeture, tout son arbre est arrêté.
    pid: Option<u32>,
}

/// Programme lancé dans le terminal, avec ses arguments.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Shell {
    pub program: PathBuf,
    #[serde(default)]
    pub args: Vec<String>,
}

/// Profil de shell proposé à l'utilisateur.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Profile {
    /// Identifiant stable, gardé dans les paramètres : pwsh, powershell, gitbash, wsl, cmd, bash…
    pub id: String,
    pub name: String,
    #[serde(flatten)]
    pub shell: Shell,
}

fn profile(id: &str, name: &str, program: PathBuf, args: &[&str]) -> Profile {
    Profile {
        id: id.into(),
        name: name.into(),
        shell: Shell {
            program,
            args: args.iter().map(|a| a.to_string()).collect(),
        },
    }
}

/// Shells installés, le premier étant celui par défaut.
pub fn profiles() -> Vec<Profile> {
    let mut out = Vec::new();
    if cfg!(windows) {
        let pwsh = find_program("pwsh").or_else(|| {
            let p = PathBuf::from(r"C:\Program Files\PowerShell\7\pwsh.exe");
            p.is_file().then_some(p)
        });
        if let Some(p) = pwsh {
            out.push(profile("pwsh", "PowerShell 7", p, &["-NoLogo"]));
        }
        if let Some(p) = find_program("powershell") {
            out.push(profile("powershell", "Windows PowerShell", p, &["-NoLogo"]));
        }
        if let Some(p) = git_bash() {
            out.push(profile("gitbash", "Git Bash", p, &["--login", "-i"]));
        }
        if let Some(p) = find_program("wsl") {
            out.push(profile("wsl", "WSL", p, &[]));
        }
        let cmd = std::env::var_os("COMSPEC")
            .map(PathBuf::from)
            .unwrap_or_else(|| "cmd.exe".into());
        out.push(profile("cmd", "Invite de commandes", cmd, &[]));
    } else {
        if let Some(sh) = std::env::var_os("SHELL").map(PathBuf::from) {
            let name = sh
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "shell".into());
            out.push(profile(&name, &name, sh, &["-l"]));
        }
        for name in ["bash", "zsh", "fish", "sh"] {
            if out.iter().any(|p| p.id == name) {
                continue;
            }
            if let Some(p) = find_program(name) {
                out.push(profile(name, name, p, &["-l"]));
            }
        }
    }
    out
}

/// bash.exe de Git for Windows, trouvé à côté de git.exe ou à l'emplacement habituel.
fn git_bash() -> Option<PathBuf> {
    let from_git = find_program("git").and_then(|git| {
        // …\Git\cmd\git.exe ou …\Git\mingw64\bin\git.exe
        git.ancestors()
            .skip(1)
            .take(3)
            .map(|d| d.join("bin").join("bash.exe"))
            .find(|p| p.is_file())
    });
    from_git.or_else(|| {
        let p = PathBuf::from(r"C:\Program Files\Git\bin\bash.exe");
        p.is_file().then_some(p)
    })
}

/// Shell par défaut : le premier profil trouvé.
pub fn default_shell() -> Shell {
    profiles()
        .into_iter()
        .next()
        .map(|p| p.shell)
        .unwrap_or_else(|| Shell {
            program: if cfg!(windows) { "cmd.exe" } else { "/bin/sh" }.into(),
            args: Vec::new(),
        })
}

/// Cherche un programme dans le PATH ; sous Windows, avec les extensions de PATHEXT.
pub fn find_program(name: &str) -> Option<PathBuf> {
    let candidate = Path::new(name);
    if candidate.components().count() > 1 {
        return candidate.is_file().then(|| candidate.to_path_buf());
    }
    let path = std::env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) && candidate.extension().is_none() {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
            .split(';')
            .filter(|e| !e.is_empty())
            .map(|e| e.to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    std::env::split_paths(&path).find_map(|dir| {
        exts.iter()
            .map(|ext| dir.join(format!("{name}{ext}")))
            .find(|p| p.is_file())
    })
}

impl Terminal {
    /// Lance le shell dans `cwd`. `on_output` reçoit le texte produit (UTF-8 complet),
    /// `on_exit` est appelé une fois quand le shell se termine.
    pub fn spawn(
        cwd: &Path,
        shell: Option<&Shell>,
        cols: u16,
        rows: u16,
        on_output: impl Fn(String) + Send + 'static,
        on_exit: impl FnOnce(Option<u32>) + Send + 'static,
    ) -> Result<Self, TermError> {
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(term_err)?;

        let shell = shell.cloned().unwrap_or_else(default_shell);
        let program = find_program(&shell.program.to_string_lossy()).ok_or_else(|| {
            TermError(format!(
                "programme introuvable : {}",
                shell.program.display()
            ))
        })?;
        let mut cmd = CommandBuilder::new(&program);
        cmd.args(&shell.args);
        cmd.cwd(cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("ATLAS_TERMINAL", "1");

        let mut child = pair.slave.spawn_command(cmd).map_err(term_err)?;
        drop(pair.slave);
        let killer = child.clone_killer();
        let pid = child.process_id();
        let mut reader = pair.master.try_clone_reader().map_err(term_err)?;
        let writer = pair.master.take_writer().map_err(term_err)?;

        std::thread::Builder::new()
            .name("atlas-term-read".into())
            .spawn(move || {
                let mut buf = [0u8; 8192];
                let mut decoder = Utf8Stream::default();
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let text = decoder.push(&buf[..n]);
                    if !text.is_empty() {
                        on_output(text);
                    }
                }
            })
            .map_err(term_err)?;

        std::thread::Builder::new()
            .name("atlas-term-wait".into())
            .spawn(move || {
                let code = child.wait().ok().map(|s| s.exit_code());
                on_exit(code);
            })
            .map_err(term_err)?;

        Ok(Self {
            master: pair.master,
            writer,
            killer,
            pid,
        })
    }

    pub fn write(&mut self, data: &str) -> Result<(), TermError> {
        self.writer.write_all(data.as_bytes()).map_err(term_err)?;
        self.writer.flush().map_err(term_err)
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), TermError> {
        self.master
            .resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(term_err)
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        // Les descendants d'abord (mvn → serveur lancé par Cargo, npm → node…) : tués avec le
        // seul shell, ils resteraient orphelins et garderaient leurs ports.
        if let Some(pid) = self.pid {
            kill_tree(pid);
        }
        let _ = self.killer.kill();
    }
}

/// Arrête un processus et tous ses descendants.
#[cfg(windows)]
fn kill_tree(pid: u32) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .creation_flags(0x0800_0000)
        .status();
}

/// Arrête le groupe de processus du shell (chef de session dans son pty).
#[cfg(unix)]
fn kill_tree(pid: u32) {
    let _ = std::process::Command::new("kill")
        .args(["-TERM", "--", &format!("-{pid}")])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// Décodage UTF-8 d'un flux découpé arbitrairement : un caractère multi-octets
/// coupé entre deux lectures est gardé jusqu'à la lecture suivante.
#[derive(Default)]
struct Utf8Stream {
    pending: Vec<u8>,
}

impl Utf8Stream {
    fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(s) => {
                    out.push_str(s);
                    self.pending.clear();
                    return out;
                }
                Err(e) => {
                    let valid = e.valid_up_to();
                    out.push_str(std::str::from_utf8(&self.pending[..valid]).unwrap());
                    match e.error_len() {
                        // Séquence incomplète en fin de tampon : on attend la suite.
                        None => {
                            self.pending.drain(..valid);
                            return out;
                        }
                        // Octets invalides : remplacés, puis on continue.
                        Some(len) => {
                            out.push('\u{FFFD}');
                            self.pending.drain(..valid + len);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_stream_keeps_split_characters() {
        let mut d = Utf8Stream::default();
        let bytes = "été ✓".as_bytes();
        let mut out = String::new();
        for b in bytes {
            out.push_str(&d.push(std::slice::from_ref(b)));
        }
        assert_eq!(out, "été ✓");
    }

    #[test]
    fn utf8_stream_replaces_invalid_bytes() {
        let mut d = Utf8Stream::default();
        assert_eq!(d.push(&[b'a', 0xFF, b'b']), "a\u{FFFD}b");
    }

    #[test]
    fn finds_profiles_and_programs() {
        let list = profiles();
        assert!(!list.is_empty());
        assert!(list.iter().all(|p| p.shell.program.is_file()));
        let name = if cfg!(windows) { "cmd" } else { "sh" };
        assert!(find_program(name).is_some());
        assert!(find_program("atlas-programme-inexistant").is_none());
    }

    #[test]
    fn runs_a_shell_and_reads_output() {
        use std::time::{Duration, Instant};

        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let dir = std::env::temp_dir();
        let mut term = Terminal::spawn(
            &dir,
            None,
            80,
            24,
            move |s| {
                let _ = tx.send(s);
            },
            |_| {},
        )
        .unwrap();
        let start = Instant::now();
        let mut sent = false;
        let mut seen = String::new();
        while start.elapsed() < Duration::from_secs(20) {
            if !sent && start.elapsed() > Duration::from_secs(2) {
                term.write("echo atlas-ok\r").unwrap();
                sent = true;
            }
            if let Ok(s) = rx.recv_timeout(Duration::from_millis(200)) {
                // ConPTY demande la position du curseur avant d'afficher quoi que ce soit ;
                // xterm.js y répond dans l'application, ici on répond à sa place.
                if s.contains("\x1b[6n") {
                    term.write("\x1b[1;1R").unwrap();
                }
                seen.push_str(&s);
                // La commande est renvoyée en écho : on attend aussi sa sortie. Avec une longue
                // invite (runners macOS), l'écho est coupé par le retour à la ligne
                // (« echo lum\ren-ok ») : la sortie seule, en début de ligne, suffit alors.
                if seen.matches("atlas-ok").count() >= 2 || seen.contains("\natlas-ok") {
                    return;
                }
            }
        }
        panic!("sortie du shell non reçue : {seen:?}");
    }
}
