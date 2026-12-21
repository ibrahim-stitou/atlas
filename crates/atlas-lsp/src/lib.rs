//! Transport LSP : lance un serveur de langage et échange des messages JSON-RPC
//! encadrés par `Content-Length` sur stdin/stdout. Le protocole lui-même
//! (initialize, complétion, diagnostics…) est géré côté interface.

pub mod install;
pub mod jdtls;
pub mod sqls;

use std::ffi::OsString;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;

pub struct Server {
    child: Child,
    stdin: Mutex<ChildStdin>,
    /// Lancé via un script `.cmd`/`.bat` : tuer `cmd.exe` laisserait le vrai serveur orphelin.
    #[cfg_attr(not(windows), allow(dead_code))]
    batch: bool,
}

impl Server {
    /// Lance `command` dans `cwd` ; `on_message` reçoit chaque message JSON, `on_exit` la fin du
    /// flux avec les dernières lignes écrites par le serveur sur sa sortie d'erreur (la cause d'un
    /// arrêt au démarrage : dépendance manquante, mauvais programme…).
    pub fn spawn(
        command: &Path,
        args: &[String],
        cwd: &Path,
        on_message: impl Fn(String) + Send + 'static,
        on_exit: impl FnOnce(String) + Send + 'static,
    ) -> io::Result<Self> {
        let mut cmd = Command::new(command);
        cmd.args(args)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd.spawn()?;
        let stdin = child.stdin.take().expect("stdin");
        let stdout = child.stdout.take().expect("stdout");
        let stderr = child.stderr.take().expect("stderr");
        let (tail_tx, tail_rx) = std::sync::mpsc::channel();
        std::thread::Builder::new()
            .name("lsp-stderr".into())
            .spawn(move || {
                let _ = tail_tx.send(read_tail(stderr, STDERR_TAIL));
            })?;
        std::thread::Builder::new()
            .name("lsp-reader".into())
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                while let Ok(Some(message)) = read_message(&mut reader) {
                    on_message(message);
                }
                // Un descendant (cmd.exe → serveur) peut garder la sortie d'erreur ouverte : on n'attend pas.
                let tail = tail_rx
                    .recv_timeout(std::time::Duration::from_secs(2))
                    .unwrap_or_default();
                on_exit(tail);
            })?;
        Ok(Self {
            child,
            stdin: Mutex::new(stdin),
            batch: is_batch(command),
        })
    }

    pub fn send(&self, message: &str) -> io::Result<()> {
        let mut stdin = self.stdin.lock().unwrap_or_else(|e| e.into_inner());
        write_message(&mut *stdin, message)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        #[cfg(windows)]
        if self.batch && matches!(self.child.try_wait(), Ok(None)) {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            // Arrête aussi les descendants (cmd.exe → node…).
            let _ = Command::new("taskkill")
                .args(["/PID", &self.child.id().to_string(), "/T", "/F"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub fn write_message(out: &mut impl Write, message: &str) -> io::Result<()> {
    write!(out, "Content-Length: {}\r\n\r\n", message.len())?;
    out.write_all(message.as_bytes())?;
    out.flush()
}

/// Lit un message ; `None` en fin de flux.
pub fn read_message(reader: &mut impl BufRead) -> io::Result<Option<String>> {
    let mut length = None;
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let header = line.trim_end();
        if header.is_empty() {
            if length.is_some() {
                break;
            }
            continue;
        }
        if let Some((name, value)) = header.split_once(':')
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse::<usize>().ok();
        }
    }
    let mut body = vec![0; length.unwrap_or(0)];
    reader.read_exact(&mut body)?;
    Ok(Some(String::from_utf8_lossy(&body).into_owned()))
}

fn is_batch(command: &Path) -> bool {
    command
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
}

/// `tsserver.js` à donner à `typescript-language-server`, qui ne cherche TypeScript que dans le
/// projet : `None` si le projet a le sien, sinon celui de l'installation globale (à côté de `tsc`).
pub fn global_tsserver(root: &Path) -> Option<PathBuf> {
    const LIB: [&str; 3] = ["typescript", "lib", "tsserver.js"];
    let local: PathBuf = std::iter::once("node_modules").chain(LIB).collect();
    if root.join(local).is_file() {
        return None;
    }
    let tsc = which("tsc")?;
    // Suit le lien symbolique de npm sous Unix ; sous Windows, `canonicalize` donnerait un chemin
    // « \\?\ » que Node ne sait pas lancer.
    #[cfg(unix)]
    let tsc = std::fs::canonicalize(&tsc).unwrap_or(tsc);
    // Windows (npm) : <prefix>/tsc.cmd et <prefix>/node_modules/typescript ;
    // Unix : <prefix>/bin/tsc → <prefix>/lib/node_modules/typescript/bin/tsc.
    tsc.ancestors().skip(1).take(4).find_map(|dir| {
        [
            dir.join("node_modules"),
            dir.join("lib").join("node_modules"),
            dir.to_path_buf(),
        ]
        .into_iter()
        .map(|base| LIB.iter().fold(base, |p, s| p.join(s)))
        .find(|p| p.is_file())
    })
}

/// Version majeure d'un paquet `typescript` (dossier contenant son `package.json`).
fn typescript_major(package: &Path) -> Option<u32> {
    // Lecture minimale du champ « version », sans analyseur JSON pour ce seul champ.
    let text = std::fs::read_to_string(package.join("package.json")).ok()?;
    let after = &text[text.find("\"version\"")? + 9..];
    let value = after
        .trim_start()
        .strip_prefix(':')?
        .trim_start()
        .strip_prefix('"')?;
    value.split('.').next()?.parse().ok()
}

/// `tsc` de TypeScript 7 ou plus (compilateur natif) : il est aussi serveur de langage
/// (`tsc --lsp --stdio`) mais n'a plus de `tsserver.js` pour `typescript-language-server`.
/// Celui du projet d'abord, puis l'installation globale ; `None` si TypeScript est en version 6
/// ou moins (`typescript-language-server` s'en charge) ou absent.
pub fn native_typescript(root: &Path) -> Option<PathBuf> {
    let local = root.join("node_modules").join("typescript");
    if local.is_dir() {
        if typescript_major(&local)? < 7 {
            return None;
        }
        let bin = root.join("node_modules").join(".bin");
        return which_in("tsc", [bin]);
    }
    if global_tsserver(root).is_some() {
        return None;
    }
    let tsc = which("tsc")?;
    #[cfg(unix)]
    let tsc = std::fs::canonicalize(&tsc).unwrap_or(tsc);
    let package = tsc.ancestors().skip(1).take(4).find_map(|dir| {
        [
            dir.join("node_modules").join("typescript"),
            dir.join("lib").join("node_modules").join("typescript"),
            dir.to_path_buf(),
        ]
        .into_iter()
        .find(|p| p.join("package.json").is_file() && p.ends_with("typescript"))
    })?;
    (typescript_major(&package)? >= 7).then_some(tsc)
}

/// Cherche un exécutable dans le PATH (avec les extensions de PATHEXT sous Windows).
/// Octets gardés de la sortie d'erreur d'un serveur.
const STDERR_TAIL: usize = 4096;

/// Ligne de pile d'appels (`from …` de Ruby, `at …` de Java/Node, `File "…"` de Python) :
/// des dizaines par erreur, qui cacheraient le message.
fn is_stack_frame(line: &str) -> bool {
    let rest = line.trim_start();
    rest.len() < line.len()
        && (rest.starts_with("from ") || rest.starts_with("at ") || rest.starts_with("File \""))
        || rest.starts_with("... ") && rest.ends_with(" more")
}

/// Lit `input` jusqu'au bout (sans le laisser se bloquer sur un tuyau plein) et rend ses
/// dernières lignes, hors lignes de pile, dans la limite de `max` octets.
fn read_tail(input: impl Read, max: usize) -> String {
    let mut reader = BufReader::new(input);
    let mut lines: std::collections::VecDeque<String> = std::collections::VecDeque::new();
    let mut size = 0;
    let mut raw = Vec::new();
    loop {
        raw.clear();
        match reader.read_until(b'\n', &mut raw) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let line = String::from_utf8_lossy(&raw).trim_end().to_string();
        if line.trim().is_empty() || is_stack_frame(&line) {
            continue;
        }
        // Une ligne démesurée (sans retour) ne garde que sa fin.
        let line = match line.len().checked_sub(max) {
            Some(cut) if cut > 0 => {
                let mut at = cut;
                while !line.is_char_boundary(at) {
                    at += 1;
                }
                line[at..].to_string()
            }
            _ => line,
        };
        size += line.len() + 1;
        lines.push_back(line);
        while size > max {
            size -= lines.pop_front().map_or(0, |l| l.len() + 1);
        }
    }
    Vec::from(lines).join("\n")
}

pub fn which(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    which_in(name, std::env::split_paths(&path))
}

/// Cherche un exécutable dans les dossiers donnés.
pub fn which_in(name: &str, dirs: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    let exts: Vec<OsString> = if cfg!(windows) {
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        pathext
            .split(';')
            .filter(|e| !e.is_empty())
            .map(OsString::from)
            .collect()
    } else {
        vec![OsString::new()]
    };
    dirs.into_iter().find_map(|dir| {
        exts.iter().find_map(|ext| {
            let mut file = dir.join(name).into_os_string();
            file.push(ext);
            let file = PathBuf::from(file);
            file.is_file().then_some(file)
        })
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn garde_la_fin_de_la_sortie_d_erreur() {
        let text: String = (0..2000).map(|i| format!("ligne {i}\n")).collect();
        let tail = super::read_tail(text.as_bytes(), 64);
        assert!(tail.ends_with("ligne 1999"));
        assert!(tail.len() <= 64);
        assert_eq!(super::read_tail("court  \n\n".as_bytes(), 64), "court");
        let ruby =
            "Installing prism\nextconf.rb failed\n\tfrom a.rb:1:in 'x'\n\tfrom b.rb:2:in 'y'\n";
        assert_eq!(
            super::read_tail(ruby.as_bytes(), 4096),
            "Installing prism\nextconf.rb failed"
        );
        let java = "Exception in thread main\n    at A.b(A.java:1)\n    ... 12 more\n";
        assert_eq!(
            super::read_tail(java.as_bytes(), 4096),
            "Exception in thread main"
        );
        let long = "é".repeat(100);
        assert!(
            super::read_tail(long.as_bytes(), 9)
                .chars()
                .all(|c| c == 'é')
        );
    }

    #[test]
    fn local_typescript_wins() {
        let dir = tempfile::tempdir().unwrap();
        let lib = dir.path().join("node_modules/typescript/lib");
        std::fs::create_dir_all(&lib).unwrap();
        std::fs::write(lib.join("tsserver.js"), "").unwrap();
        assert_eq!(super::global_tsserver(dir.path()), None);
    }

    #[test]
    fn typescript_natif_du_projet() {
        let dir = tempfile::tempdir().unwrap();
        let ts = dir.path().join("node_modules/typescript");
        std::fs::create_dir_all(&ts).unwrap();
        std::fs::write(ts.join("package.json"), r#"{"version":"5.6.3"}"#).unwrap();
        // TypeScript 5 : typescript-language-server s'en charge.
        assert_eq!(super::native_typescript(dir.path()), None);
        std::fs::write(ts.join("package.json"), r#"{"version":"7.0.2"}"#).unwrap();
        let bin = dir.path().join("node_modules/.bin");
        std::fs::create_dir_all(&bin).unwrap();
        let tsc = bin.join(if cfg!(windows) { "tsc.cmd" } else { "tsc" });
        std::fs::write(&tsc, "").unwrap();
        assert!(super::native_typescript(dir.path()).is_some());
    }

    #[test]
    fn batch_scripts() {
        assert!(super::is_batch(std::path::Path::new("C:/npm/tsls.CMD")));
        assert!(!super::is_batch(std::path::Path::new(
            "/usr/bin/rust-analyzer"
        )));
    }

    use super::*;
    use std::io::Cursor;

    #[test]
    fn framing_roundtrip() {
        let mut buf = Vec::new();
        write_message(&mut buf, r#"{"id":1,"texte":"é"}"#).unwrap();
        write_message(&mut buf, "{}").unwrap();
        let mut reader = Cursor::new(buf);
        assert_eq!(
            read_message(&mut reader).unwrap().as_deref(),
            Some(r#"{"id":1,"texte":"é"}"#)
        );
        assert_eq!(read_message(&mut reader).unwrap().as_deref(), Some("{}"));
        assert_eq!(read_message(&mut reader).unwrap(), None);
    }

    #[test]
    fn extra_headers_are_ignored() {
        let raw = "Content-Type: application/vscode-jsonrpc\r\ncontent-length: 2\r\n\r\n{}";
        assert_eq!(
            read_message(&mut Cursor::new(raw)).unwrap().as_deref(),
            Some("{}")
        );
    }

    /// Échange réel avec rust-analyzer : `cargo test -p atlas-lsp -- --ignored`.
    #[test]
    #[ignore]
    fn initialize_rust_analyzer() {
        use std::sync::mpsc;
        let command = which("rust-analyzer").expect("rust-analyzer dans le PATH");
        let (tx, rx) = mpsc::channel();
        let server = Server::spawn(
            &command,
            &[],
            &std::env::temp_dir(),
            move |m| tx.send(m).unwrap(),
            |_| {},
        )
        .unwrap();
        server
            .send(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}"#)
            .unwrap();
        let reply = rx
            .recv_timeout(std::time::Duration::from_secs(30))
            .expect("réponse à initialize");
        assert!(
            reply.contains(r#""id":1"#) && reply.contains("capabilities"),
            "{reply}"
        );
    }

    #[test]
    fn finds_git_in_path() {
        assert!(which("git").is_some());
        assert!(which("introuvable-atlas-xyz").is_none());
    }
}
