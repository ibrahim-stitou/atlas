//! Remises (stash), étiquettes, branches, fusion et rebase, conflits, indexation partielle.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::{GitError, Result, git, output, run, run_input, text};

fn simple(root: &Path, args: &[&str]) -> Result<String> {
    let mut cmd = git(root);
    cmd.args(args);
    // Ni éditeur ni pager : les messages par défaut sont gardés.
    cmd.env("GIT_EDITOR", "true")
        .env("GIT_SEQUENCE_EDITOR", "true");
    Ok(text(run(cmd)?).trim().to_owned())
}

fn git_dir(root: &Path) -> Option<PathBuf> {
    let dir = output(root, &["rev-parse", "--git-dir"]);
    let dir = dir.trim();
    (!dir.is_empty()).then(|| root.join(dir))
}

/// Opération interrompue (conflits à résoudre) : `merge`, `rebase`, `cherry-pick`, `revert`.
pub fn operation(root: &Path) -> Option<String> {
    let dir = git_dir(root)?;
    let op = if dir.join("rebase-merge").exists() || dir.join("rebase-apply").exists() {
        "rebase"
    } else if dir.join("MERGE_HEAD").exists() {
        "merge"
    } else if dir.join("CHERRY_PICK_HEAD").exists() {
        "cherry-pick"
    } else if dir.join("REVERT_HEAD").exists() {
        "revert"
    } else {
        return None;
    };
    Some(op.to_owned())
}

/// Continue l'opération en cours une fois les conflits résolus et indexés.
pub fn continue_operation(root: &Path) -> Result<String> {
    match operation(root).as_deref() {
        // Message par défaut sans ses lignes de commentaire (« # Conflicts: »…).
        Some("merge") => simple(root, &["commit", "--no-edit", "--cleanup=strip"]),
        Some(op @ ("rebase" | "cherry-pick" | "revert")) => {
            simple(root, &["-c", "commit.cleanup=strip", op, "--continue"])
        }
        _ => Err(GitError::Failed("aucune opération en cours".into())),
    }
}

pub fn abort_operation(root: &Path) -> Result<String> {
    match operation(root).as_deref() {
        Some(op @ ("merge" | "rebase" | "cherry-pick" | "revert")) => {
            simple(root, &[op, "--abort"])
        }
        _ => Err(GitError::Failed("aucune opération en cours".into())),
    }
}

// ── Remises ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Stash {
    pub index: u32,
    pub message: String,
    pub time: i64,
}

pub fn stashes(root: &Path) -> Result<Vec<Stash>> {
    let mut cmd = git(root);
    cmd.args(["stash", "list", "--format=%gd%x1f%gs%x1f%ct"]);
    Ok(text(run(cmd)?)
        .lines()
        .filter_map(|l| {
            let mut f = l.split('\x1f');
            let name = f.next()?;
            let index = name
                .strip_prefix("stash@{")?
                .strip_suffix('}')?
                .parse()
                .ok()?;
            Some(Stash {
                index,
                message: f.next().unwrap_or_default().to_owned(),
                time: f.next().and_then(|t| t.parse().ok()).unwrap_or(0),
            })
        })
        .collect())
}

pub fn stash_push(root: &Path, message: &str, untracked: bool) -> Result<String> {
    let mut args = vec!["stash", "push"];
    if untracked {
        args.push("--include-untracked");
    }
    if !message.trim().is_empty() {
        args.extend(["-m", message.trim()]);
    }
    simple(root, &args)
}

/// `apply`, `pop` ou `drop` d'une remise.
pub fn stash_action(root: &Path, action: &str, index: u32) -> Result<String> {
    if !matches!(action, "apply" | "pop" | "drop") {
        return Err(GitError::Failed(format!("action inconnue : {action}")));
    }
    simple(root, &["stash", action, &format!("stash@{{{index}}}")])
}

// ── Étiquettes et branches ───────────────────────────────────────────────

pub fn tags(root: &Path) -> Result<Vec<String>> {
    let mut cmd = git(root);
    cmd.args(["tag", "--sort=-creatordate", "--format=%(refname:short)"]);
    Ok(text(run(cmd)?).lines().map(str::to_owned).collect())
}

/// Étiquette `name` sur `rev` (HEAD si vide), annotée si `message` n'est pas vide.
pub fn tag_create(root: &Path, name: &str, message: &str, rev: &str) -> Result<String> {
    let mut args = vec!["tag"];
    if !message.trim().is_empty() {
        args.extend(["-a", "-m", message.trim()]);
    }
    args.extend(["--", name]);
    if !rev.is_empty() {
        args.push(rev);
    }
    simple(root, &args)
}

pub fn tag_delete(root: &Path, name: &str) -> Result<String> {
    simple(root, &["tag", "-d", "--", name])
}

pub fn remote_branches(root: &Path) -> Result<Vec<String>> {
    let mut cmd = git(root);
    cmd.args(["branch", "-r", "--format=%(refname:short)"]);
    Ok(text(run(cmd)?)
        .lines()
        .filter(|b| !b.ends_with("/HEAD") && b.contains('/'))
        .map(str::to_owned)
        .collect())
}

pub fn branch_delete(root: &Path, name: &str, force: bool) -> Result<String> {
    simple(
        root,
        &["branch", if force { "-D" } else { "-d" }, "--", name],
    )
}

/// Crée la branche `name` sur `rev` et s'y place.
pub fn branch_at(root: &Path, name: &str, rev: &str) -> Result<String> {
    simple(root, &["switch", "-c", name, rev])
}

/// `merge`, `rebase`, `cherry-pick` ou `revert` d'une révision dans la branche actuelle.
pub fn integrate(root: &Path, action: &str, rev: &str) -> Result<String> {
    match action {
        "merge" => simple(root, &["merge", "--no-edit", rev]),
        "rebase" => simple(root, &["rebase", rev]),
        "cherry-pick" => simple(root, &["cherry-pick", rev]),
        "revert" => simple(root, &["revert", "--no-edit", rev]),
        _ => Err(GitError::Failed(format!("action inconnue : {action}"))),
    }
}

pub fn push_tags(root: &Path) -> Result<String> {
    let mut cmd = git(root);
    cmd.args(["push", "--tags"]);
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

// ── Conflits ─────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
pub struct ConflictSides {
    /// Ancêtre commun (étape 1), le nôtre (2), le leur (3) ; absent pour un fichier ajouté ou supprimé d'un côté.
    pub base: Option<String>,
    pub ours: Option<String>,
    pub theirs: Option<String>,
}

pub fn conflict_sides(root: &Path, path: &str) -> Result<ConflictSides> {
    let stage = |n: u8| crate::log::show_text(root, &format!(":{n}"), path);
    Ok(ConflictSides {
        base: stage(1)?,
        ours: stage(2)?,
        theirs: stage(3)?,
    })
}

/// Résout tout le fichier avec un côté (`ours` ou `theirs`) et l'indexe.
pub fn resolve_side(root: &Path, path: &str, side: &str) -> Result<()> {
    if !matches!(side, "ours" | "theirs") {
        return Err(GitError::Failed(format!("côté inconnu : {side}")));
    }
    simple(root, &["checkout", &format!("--{side}"), "--", path])?;
    simple(root, &["add", "--", path]).map(|_| ())
}

// ── Indexation partielle ─────────────────────────────────────────────────

/// Remplace le contenu indexé de `path` par `content` (bloc par bloc depuis le diff).
pub fn stage_content(root: &Path, path: &str, content: &str) -> Result<()> {
    let mut cmd = git(root);
    // `--path` applique les filtres du fichier (fins de ligne…) comme `git add`.
    cmd.args(["hash-object", "-w", "--stdin", "--path", path]);
    let hash = text(run_input(cmd, content.as_bytes())?).trim().to_owned();
    let mode = output(root, &["ls-files", "-s", "--", path])
        .split_whitespace()
        .next()
        .map(str::to_owned)
        .or_else(|| {
            output(root, &["ls-tree", "HEAD", "--", path])
                .split_whitespace()
                .next()
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "100644".into());
    simple(
        root,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            &format!("{mode},{hash},{path}"),
        ],
    )
    .map(|_| ())
}

/// Nom du dossier créé par `git clone` pour cette adresse (`…/projet.git` → `projet`).
pub fn repo_dir_name(url: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches(['/', '\\']);
    let last = trimmed.rsplit(['/', '\\', ':']).next()?;
    let name = last.strip_suffix(".git").unwrap_or(last);
    (!name.is_empty() && name != "." && name != "..").then(|| name.to_owned())
}

/// Clone `url` dans un nouveau dossier de `parent` ; renvoie le chemin du dépôt.
pub fn clone(url: &str, parent: &Path) -> Result<PathBuf> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('-') {
        return Err(GitError::Failed("adresse de dépôt invalide".into()));
    }
    let name =
        repo_dir_name(url).ok_or_else(|| GitError::Failed("adresse de dépôt invalide".into()))?;
    let dest = parent.join(&name);
    if dest.exists() {
        return Err(GitError::Failed(format!(
            "le dossier « {name} » existe déjà dans {}",
            parent.display()
        )));
    }
    let mut cmd = git(parent);
    cmd.args(["clone", "--", url, &name]);
    run(cmd)?;
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{commit, stage};
    use std::fs;

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.name", "Test"],
            &["config", "user.email", "test@example.com"],
            &["config", "commit.gpgsign", "false"],
            &["config", "core.autocrlf", "false"],
        ] {
            simple(dir.path(), args).unwrap();
        }
        dir
    }

    fn commit_file(root: &Path, name: &str, body: &str, message: &str) {
        fs::write(root.join(name), body).unwrap();
        stage(root, &[name.into()]).unwrap();
        commit(root, message, false).unwrap();
    }

    #[test]
    fn merge_conflict_sides_and_abort() {
        let dir = repo();
        let root = dir.path();
        commit_file(root, "a.txt", "un\ndeux\n", "base");
        simple(root, &["switch", "-c", "autre"]).unwrap();
        commit_file(root, "a.txt", "un\nLEUR\n", "leur");
        simple(root, &["switch", "main"]).unwrap();
        commit_file(root, "a.txt", "un\nNOTRE\n", "notre");

        assert!(integrate(root, "merge", "autre").is_err());
        assert_eq!(operation(root).as_deref(), Some("merge"));
        let sides = conflict_sides(root, "a.txt").unwrap();
        assert_eq!(sides.base.as_deref(), Some("un\ndeux\n"));
        assert_eq!(sides.ours.as_deref(), Some("un\nNOTRE\n"));
        assert_eq!(sides.theirs.as_deref(), Some("un\nLEUR\n"));
        abort_operation(root).unwrap();
        assert_eq!(operation(root), None);

        assert!(integrate(root, "merge", "autre").is_err());
        resolve_side(root, "a.txt", "theirs").unwrap();
        continue_operation(root).unwrap();
        assert_eq!(operation(root), None);
        assert_eq!(
            fs::read_to_string(root.join("a.txt")).unwrap(),
            "un\nLEUR\n"
        );
    }

    #[test]
    fn stash_tags_branches() {
        let dir = repo();
        let root = dir.path();
        commit_file(root, "a.txt", "un\n", "base");
        fs::write(root.join("a.txt"), "deux\n").unwrap();
        stash_push(root, "essai", false).unwrap();
        let list = stashes(root).unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].message.contains("essai"));
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "un\n");
        stash_action(root, "pop", 0).unwrap();
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "deux\n");
        assert!(stashes(root).unwrap().is_empty());

        tag_create(root, "v1", "", "").unwrap();
        tag_create(root, "v2", "version 2", "HEAD").unwrap();
        assert_eq!(tags(root).unwrap().len(), 2);
        tag_delete(root, "v1").unwrap();
        assert_eq!(tags(root).unwrap(), vec!["v2"]);

        branch_at(root, "fonction", "HEAD").unwrap();
        simple(root, &["switch", "main"]).unwrap();
        branch_delete(root, "fonction", false).unwrap();
        assert_eq!(crate::branches(root).unwrap(), vec!["main"]);
    }

    #[test]
    fn stages_content_partially() {
        let dir = repo();
        let root = dir.path();
        commit_file(root, "a.txt", "un\ndeux\ntrois\n", "base");
        fs::write(root.join("a.txt"), "UN\ndeux\nTROIS\n").unwrap();
        stage_content(root, "a.txt", "UN\ndeux\ntrois\n").unwrap();
        assert_eq!(
            crate::log::show_text(root, "", "a.txt").unwrap().as_deref(),
            Some("UN\ndeux\ntrois\n")
        );
        let st = crate::status(root).unwrap().unwrap();
        assert_eq!((st.files[0].index, st.files[0].worktree), ('M', 'M'));
        // Nouveau fichier non suivi : ajouté à l'index avec le mode par défaut.
        stage_content(root, "b.txt", "b\n").unwrap();
        assert_eq!(
            crate::log::show_text(root, "", "b.txt").unwrap().as_deref(),
            Some("b\n")
        );
    }

    #[test]
    fn nom_du_dossier_clone() {
        assert_eq!(
            super::repo_dir_name("https://github.com/o/projet.git").as_deref(),
            Some("projet")
        );
        assert_eq!(
            super::repo_dir_name("git@github.com:o/outil.git/").as_deref(),
            Some("outil")
        );
        assert_eq!(
            super::repo_dir_name(r"C:\depots\local").as_deref(),
            Some("local")
        );
        assert_eq!(
            super::repo_dir_name("https://github.com/"),
            Some("github.com".into())
        );
        assert_eq!(super::repo_dir_name(""), None);
    }
}
