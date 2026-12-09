//! Terminal intégré : un vrai pseudo-terminal (ConPTY sous Windows, PTY Unix ailleurs).

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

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
}

/// Shell par défaut : PowerShell 7 puis Windows PowerShell sous Windows, `$SHELL` ailleurs.
pub fn default_shell() -> PathBuf {
    if cfg!(windows) {
        find_in_path("pwsh.exe")
            .or_else(|| find_in_path("powershell.exe"))
            .unwrap_or_else(|| {
                PathBuf::from(std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into()))
            })
    } else {
        PathBuf::from(std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into()))
    }
}

fn find_in_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|d| d.join(name))
        .find(|p| p.is_file())
}

impl Terminal {
    /// Lance le shell dans `cwd`. `on_output` reçoit le texte produit (UTF-8 complet),
    /// `on_exit` est appelé une fois quand le shell se termine.
    pub fn spawn(
        cwd: &Path,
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

        let shell = default_shell();
        let mut cmd = CommandBuilder::new(&shell);
        if shell
            .file_stem()
            .is_some_and(|s| s == "pwsh" || s == "powershell")
        {
            cmd.arg("-NoLogo");
        }
        cmd.cwd(cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("LUMEN_TERMINAL", "1");

        let mut child = pair.slave.spawn_command(cmd).map_err(term_err)?;
        drop(pair.slave);
        let killer = child.clone_killer();
        let mut reader = pair.master.try_clone_reader().map_err(term_err)?;
        let writer = pair.master.take_writer().map_err(term_err)?;

        std::thread::Builder::new()
            .name("lumen-term-read".into())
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
            .name("lumen-term-wait".into())
            .spawn(move || {
                let code = child.wait().ok().map(|s| s.exit_code());
                on_exit(code);
            })
            .map_err(term_err)?;

        Ok(Self {
            master: pair.master,
            writer,
            killer,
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
        let _ = self.killer.kill();
    }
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
    fn runs_a_shell_and_reads_output() {
        use std::time::{Duration, Instant};

        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let dir = std::env::temp_dir();
        let mut term = Terminal::spawn(
            &dir,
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
                term.write("echo lumen-ok\r").unwrap();
                sent = true;
            }
            if let Ok(s) = rx.recv_timeout(Duration::from_millis(200)) {
                // ConPTY demande la position du curseur avant d'afficher quoi que ce soit ;
                // xterm.js y répond dans l'application, ici on répond à sa place.
                if s.contains("\x1b[6n") {
                    term.write("\x1b[1;1R").unwrap();
                }
                seen.push_str(&s);
                // La commande est renvoyée en écho : on attend aussi sa sortie.
                if seen.matches("lumen-ok").count() >= 2 {
                    return;
                }
            }
        }
        panic!("sortie du shell non reçue : {seen:?}");
    }
}
