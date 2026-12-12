//! Git via l'exécutable `git` de l'utilisateur : pas de libgit2 en mémoire, et
//! la configuration, les identifiants, les hooks et la signature sont respectés.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

pub mod blame;
pub mod github;
pub mod log;
pub mod ops;

#[derive(Debug, thiserror::Error)]
pub enum GitError {
    #[error("git est introuvable : installez Git et ajoutez-le au PATH")]
    Missing,
    #[error("{0}")]
    Failed(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, GitError>;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FileChange {
    /// Chemin relatif à la racine du dépôt, séparateurs `/`.
    pub path: String,
    /// Ancien chemin d'un renommage.
    pub from: Option<String>,
    /// Lettre d'état dans l'index (`M`, `A`, `D`, `R`…) ou `.` si rien d'indexé.
    pub index: char,
    /// Lettre d'état dans l'arbre de travail, `?` pour un fichier non suivi.
    pub worktree: char,
    pub conflict: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct RepoStatus {
    pub root: String,
    /// `None` en HEAD détachée.
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<FileChange>,
    /// Opération interrompue : `merge`, `rebase`, `cherry-pick` ou `revert`.
    pub operation: Option<String>,
}

pub(crate) fn git(dir: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub(crate) fn run(mut cmd: Command) -> Result<Vec<u8>> {
    let out = cmd.output().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => GitError::Missing,
        _ => GitError::Io(e),
    })?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        let msg = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        let msg = if msg.is_empty() {
            String::from_utf8_lossy(&out.stdout).trim().to_owned()
        } else {
            msg
        };
        Err(GitError::Failed(msg))
    }
}

pub(crate) fn text(bytes: Vec<u8>) -> String {
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Racine du dépôt contenant `dir`, ou `None` hors dépôt.
pub fn toplevel(dir: &Path) -> Result<Option<PathBuf>> {
    let mut cmd = git(dir);
    cmd.args(["rev-parse", "--show-toplevel"]);
    match run(cmd) {
        Ok(out) => Ok(Some(PathBuf::from(text(out).trim()))),
        Err(GitError::Failed(_)) => Ok(None),
        Err(e) => Err(e),
    }
}

/// État du dépôt contenant `dir` ; `None` si ce n'est pas un dépôt.
pub fn status(dir: &Path) -> Result<Option<RepoStatus>> {
    let Some(root) = toplevel(dir)? else {
        return Ok(None);
    };
    let mut cmd = git(&root);
    cmd.args(["status", "--porcelain=v2", "--branch", "-z"]);
    let mut status = parse_status(&text(run(cmd)?));
    status.root = root.to_string_lossy().into_owned();
    status.operation = ops::operation(&root);
    Ok(Some(status))
}

/// Analyse `git status --porcelain=v2 --branch -z`.
pub fn parse_status(out: &str) -> RepoStatus {
    let mut status = RepoStatus::default();
    let mut fields = out.split('\0').filter(|f| !f.is_empty());
    while let Some(field) = fields.next() {
        let (kind, rest) = field.split_once(' ').unwrap_or((field, ""));
        match kind {
            "#" => {
                let (key, value) = rest.split_once(' ').unwrap_or((rest, ""));
                match key {
                    "branch.head" if value != "(detached)" => {
                        status.branch = Some(value.to_owned())
                    }
                    "branch.upstream" => status.upstream = Some(value.to_owned()),
                    "branch.ab" => {
                        for part in value.split(' ') {
                            if let Some(n) = part.strip_prefix('+') {
                                status.ahead = n.parse().unwrap_or(0);
                            } else if let Some(n) = part.strip_prefix('-') {
                                status.behind = n.parse().unwrap_or(0);
                            }
                        }
                    }
                    _ => {}
                }
            }
            // 1 XY sub mH mI mW hH hI path
            // 2 XY sub mH mI mW hH hI Xscore path, puis l'ancien chemin dans le champ suivant
            // u XY sub m1 m2 m3 mW h1 h2 h3 path
            "1" | "2" | "u" => {
                let skip = match kind {
                    "1" => 7,
                    "2" => 8,
                    _ => 9,
                };
                let mut parts = rest.splitn(skip + 1, ' ');
                let xy: Vec<char> = parts.next().unwrap_or("..").chars().collect();
                let path = parts.nth(skip - 1).unwrap_or_default().to_owned();
                let from = (kind == "2").then(|| fields.next().unwrap_or_default().to_owned());
                status.files.push(FileChange {
                    path,
                    from,
                    index: xy.first().copied().unwrap_or('.'),
                    worktree: xy.get(1).copied().unwrap_or('.'),
                    conflict: kind == "u",
                });
            }
            "?" => status.files.push(FileChange {
                path: rest.to_owned(),
                from: None,
                index: '.',
                worktree: '?',
                conflict: false,
            }),
            _ => {}
        }
    }
    status
}

/// Contenu du fichier dans HEAD, `None` s'il n'y est pas (nouveau fichier, dépôt vide, hors dépôt).
pub fn head_text(file: &Path) -> Result<Option<String>> {
    let (Some(dir), Some(name)) = (file.parent(), file.file_name()) else {
        return Ok(None);
    };
    let mut cmd = git(dir);
    // `HEAD:./nom` : chemin relatif au dossier courant, pas à la racine du dépôt.
    cmd.arg("show")
        .arg(format!("HEAD:./{}", name.to_string_lossy()));
    match run(cmd) {
        Ok(out) => Ok(Some(text(out))),
        Err(GitError::Failed(_)) => Ok(None),
        Err(e) => Err(e),
    }
}

fn with_paths(root: &Path, args: &[&str], paths: &[String]) -> Result<()> {
    let mut cmd = git(root);
    cmd.args(args).arg("--").args(paths);
    run(cmd).map(|_| ())
}

pub fn stage(root: &Path, paths: &[String]) -> Result<()> {
    with_paths(root, &["add", "-A"], paths)
}

pub fn unstage(root: &Path, paths: &[String]) -> Result<()> {
    // `restore --staged` exige un HEAD : dans un dépôt sans commit, on retire de l'index.
    with_paths(root, &["restore", "--staged"], paths)
        .or_else(|_| with_paths(root, &["rm", "--cached", "-r", "-q"], paths))
}

/// Annule les modifications non indexées des fichiers suivis.
pub fn discard(root: &Path, paths: &[String]) -> Result<()> {
    with_paths(root, &["restore", "--worktree"], paths)
}

/// Exécute la commande avec `input` sur l'entrée standard.
pub(crate) fn run_input(mut cmd: Command, input: &[u8]) -> Result<Vec<u8>> {
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => GitError::Missing,
        _ => GitError::Io(e),
    })?;
    let mut stdin = child.stdin.take().expect("stdin");
    // Écriture dans un fil à part : une grosse entrée ne bloque pas la lecture de la sortie.
    let data = input.to_vec();
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(&data);
    });
    let out = child.wait_with_output()?;
    let _ = writer.join();
    if out.status.success() {
        Ok(out.stdout)
    } else {
        let err = text(out.stderr);
        let msg = if err.trim().is_empty() {
            text(out.stdout)
        } else {
            err
        };
        Err(GitError::Failed(msg.trim().to_owned()))
    }
}

/// Commit avec le message lu sur l'entrée standard (multiligne, sans échappement).
pub fn commit(root: &Path, message: &str, amend: bool) -> Result<String> {
    let mut cmd = git(root);
    cmd.args(["commit", "--file=-"]);
    if amend {
        cmd.arg("--amend");
    }
    Ok(text(run_input(cmd, message.as_bytes())?)
        .lines()
        .next()
        .unwrap_or_default()
        .to_owned())
}

/// `push`, `pull` ou `fetch` ; publie la branche si elle n'a pas encore d'amont.
pub fn sync(root: &Path, action: &str) -> Result<String> {
    let mut cmd = git(root);
    match action {
        "pull" => cmd.args(["pull", "--ff-only"]),
        "fetch" => cmd.args(["fetch", "--prune"]),
        "push" => {
            let st = status(root)?.unwrap_or_default();
            match (&st.upstream, &st.branch) {
                (None, Some(branch)) => {
                    cmd.args(["push", "--set-upstream", "origin", branch.as_str()])
                }
                _ => cmd.arg("push"),
            }
        }
        other => return Err(GitError::Failed(format!("action inconnue : {other}"))),
    };
    let out = cmd.output()?;
    let all = format!("{}{}", text(out.stdout), text(out.stderr))
        .trim()
        .to_owned();
    if out.status.success() {
        Ok(all)
    } else {
        Err(GitError::Failed(all))
    }
}

pub fn branches(root: &Path) -> Result<Vec<String>> {
    let mut cmd = git(root);
    cmd.args(["branch", "--format=%(refname:short)"]);
    Ok(text(run(cmd)?).lines().map(str::to_owned).collect())
}

/// Change de branche ; `create` la crée depuis la position actuelle.
pub fn switch(root: &Path, branch: &str, create: bool) -> Result<()> {
    let mut cmd = git(root);
    cmd.arg("switch");
    if create {
        cmd.arg("-c");
    }
    cmd.arg(branch);
    run(cmd).map(|_| ())
}

/// Ce qui sera validé, pour rédiger le message de commit.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PendingChanges {
    /// Vrai si l'index contient des changements (sinon, tout sera indexé au commit).
    pub staged: bool,
    pub stat: String,
    pub diff: String,
    /// Nouveaux fichiers non suivis (absents du diff).
    pub untracked: Vec<String>,
    /// Sujets des derniers commits, pour reprendre leur style et leur langue.
    pub recent: Vec<String>,
}

pub(crate) fn output(root: &Path, args: &[&str]) -> String {
    let mut cmd = git(root);
    cmd.args(args);
    run(cmd).map(text).unwrap_or_default()
}

pub fn pending_changes(root: &Path) -> Result<PendingChanges> {
    let staged = !output(root, &["diff", "--cached", "--name-only"])
        .trim()
        .is_empty();
    let (stat, diff) = if staged {
        (
            output(root, &["diff", "--cached", "--stat"]),
            output(root, &["diff", "--cached", "--no-color", "-U2"]),
        )
    } else {
        // Dépôt sans commit : pas de HEAD, le diff de l'arbre suffit.
        let has_head = {
            let mut cmd = git(root);
            cmd.args(["rev-parse", "--verify", "-q", "HEAD"]);
            run(cmd).is_ok()
        };
        let base: &[&str] = if has_head { &["HEAD"] } else { &[] };
        (
            output(root, &[&["diff", "--stat"][..], base].concat()),
            output(root, &[&["diff", "--no-color", "-U2"][..], base].concat()),
        )
    };
    let untracked = if staged {
        Vec::new()
    } else {
        output(root, &["ls-files", "--others", "--exclude-standard"])
            .lines()
            .map(str::to_owned)
            .collect()
    };
    let recent = output(root, &["log", "-n", "12", "--format=%s"])
        .lines()
        .map(str::to_owned)
        .collect();
    Ok(PendingChanges {
        staged,
        stat,
        diff,
        untracked,
        recent,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn pending_changes_prefers_index_then_worktree() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a.txt"), "un\n").unwrap();
        let first = pending_changes(root).unwrap();
        assert!(!first.staged);
        assert_eq!(first.untracked, vec!["a.txt".to_string()]);
        assert!(first.recent.is_empty());

        stage(root, &["a.txt".into()]).unwrap();
        commit(root, "Premier commit", false).unwrap();
        fs::write(root.join("a.txt"), "un\ndeux\n").unwrap();
        let worktree = pending_changes(root).unwrap();
        assert!(!worktree.staged);
        assert!(worktree.diff.contains("+deux"));
        assert_eq!(worktree.recent, vec!["Premier commit".to_string()]);

        fs::write(root.join("b.txt"), "b\n").unwrap();
        stage(root, &["b.txt".into()]).unwrap();
        let index = pending_changes(root).unwrap();
        assert!(index.staged);
        assert!(index.diff.contains("+b") && !index.diff.contains("+deux"));
        assert!(index.untracked.is_empty());
    }

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.name", "Test"],
            &["config", "user.email", "test@example.com"],
            &["config", "commit.gpgsign", "false"],
            &["config", "core.autocrlf", "false"],
        ] {
            let mut cmd = git(dir.path());
            cmd.args(args);
            run(cmd).unwrap();
        }
        dir
    }

    #[test]
    fn parse_porcelain_v2() {
        let out = "# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -1\0\
1 .M N... 100644 100644 100644 h1 h2 src/a b.rs\0\
2 R. N... 100644 100644 100644 h1 h2 R100 new.rs\0old.rs\0\
u UU N... 100644 100644 100644 100644 h1 h2 h3 conflit.rs\0? notes.txt\0";
        let st = parse_status(out);
        assert_eq!(st.branch.as_deref(), Some("main"));
        assert_eq!(st.upstream.as_deref(), Some("origin/main"));
        assert_eq!((st.ahead, st.behind), (2, 1));
        assert_eq!(st.files.len(), 4);
        assert_eq!(st.files[0].path, "src/a b.rs");
        assert_eq!((st.files[0].index, st.files[0].worktree), ('.', 'M'));
        assert_eq!(st.files[1].path, "new.rs");
        assert_eq!(st.files[1].from.as_deref(), Some("old.rs"));
        assert!(st.files[2].conflict);
        assert_eq!(st.files[2].path, "conflit.rs");
        assert_eq!(
            (st.files[3].path.as_str(), st.files[3].worktree),
            ("notes.txt", '?')
        );
    }

    #[test]
    fn stage_commit_and_head_text() {
        let dir = repo();
        let root = dir.path();
        let file = root.join("a.txt");
        fs::write(&file, "un\n").unwrap();

        let st = status(root).unwrap().unwrap();
        assert_eq!(st.files[0].worktree, '?');
        assert_eq!(head_text(&file).unwrap(), None);

        stage(root, &["a.txt".into()]).unwrap();
        assert_eq!(status(root).unwrap().unwrap().files[0].index, 'A');
        unstage(root, &["a.txt".into()]).unwrap();
        assert_eq!(status(root).unwrap().unwrap().files[0].worktree, '?');

        stage(root, &["a.txt".into()]).unwrap();
        commit(root, "premier\n\ncorps", false).unwrap();
        assert!(status(root).unwrap().unwrap().files.is_empty());
        assert_eq!(head_text(&file).unwrap().as_deref(), Some("un\n"));

        fs::write(&file, "deux\n").unwrap();
        let st = status(root).unwrap().unwrap();
        assert_eq!((st.files[0].index, st.files[0].worktree), ('.', 'M'));
        discard(root, &["a.txt".into()]).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "un\n");

        switch(root, "fonction", true).unwrap();
        assert_eq!(
            status(root).unwrap().unwrap().branch.as_deref(),
            Some("fonction")
        );
        assert_eq!(branches(root).unwrap(), vec!["fonction", "main"]);
    }

    #[test]
    fn outside_a_repository() {
        let dir = tempfile::tempdir().unwrap();
        assert!(status(dir.path()).unwrap().is_none());
    }
}
