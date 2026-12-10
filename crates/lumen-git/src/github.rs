//! Pull requests GitHub via l'outil `gh` de l'utilisateur (son authentification, ses droits).
//! Les réponses JSON de `gh` sont transmises telles quelles à l'interface.

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::{GitError, Result, git, run, text};

fn gh(root: &Path) -> Command {
    let mut cmd = Command::new("gh");
    cmd.current_dir(root)
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn run_gh(mut cmd: Command, input: Option<&str>) -> Result<String> {
    if input.is_some() {
        cmd.stdin(Stdio::piped());
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => GitError::Failed(
            "GitHub CLI (gh) est introuvable : installez-le, puis lancez « gh auth login »".into(),
        ),
        _ => GitError::Io(e),
    })?;
    if let Some(input) = input {
        child
            .stdin
            .take()
            .expect("stdin")
            .write_all(input.as_bytes())?;
    }
    let out = child.wait_with_output()?;
    if out.status.success() {
        Ok(text(out.stdout))
    } else {
        let msg = text(out.stderr).trim().to_owned();
        Err(GitError::Failed(if msg.is_empty() {
            "gh a échoué".into()
        } else {
            msg
        }))
    }
}

const LIST_FIELDS: &str = "number,title,author,headRefName,baseRefName,isDraft,updatedAt,reviewDecision,url,additions,deletions";
const VIEW_FIELDS: &str = "number,title,body,author,state,isDraft,headRefName,baseRefName,url,comments,reviews,files,additions,deletions,reviewDecision,createdAt,mergeable";

/// Pull requests (`open`, `closed`, `merged` ou `all`), JSON de `gh pr list`.
pub fn pr_list(root: &Path, state: &str) -> Result<String> {
    let mut cmd = gh(root);
    cmd.args([
        "pr",
        "list",
        "--limit",
        "50",
        "--state",
        state,
        "--json",
        LIST_FIELDS,
    ]);
    run_gh(cmd, None)
}

/// Détail d'une pull request, JSON de `gh pr view`.
pub fn pr_view(root: &Path, number: u32) -> Result<String> {
    let mut cmd = gh(root);
    cmd.args(["pr", "view", &number.to_string(), "--json", VIEW_FIELDS]);
    run_gh(cmd, None)
}

#[derive(Debug, Clone, Serialize)]
pub struct PrRevisions {
    /// Référence locale de la tête de la PR.
    pub head: String,
    /// Ancêtre commun avec la branche cible : base des diffs.
    pub base: String,
}

/// Récupère la tête de la PR et sa branche cible sous `refs/lumen/`, sans toucher aux branches locales.
pub fn pr_fetch(root: &Path, number: u32, base_branch: &str) -> Result<PrRevisions> {
    let head = format!("refs/lumen/pr/{number}");
    let base_ref = format!("refs/lumen/pr/{number}-base");
    let mut cmd = git(root);
    cmd.args(["fetch", "--no-tags", "origin"])
        .arg(format!("+refs/pull/{number}/head:{head}"))
        .arg(format!("+refs/heads/{base_branch}:{base_ref}"));
    run(cmd)?;
    let mut cmd = git(root);
    cmd.args(["merge-base", &head, &base_ref]);
    let base = text(run(cmd)?).trim().to_owned();
    Ok(PrRevisions { head, base })
}

pub fn pr_comment(root: &Path, number: u32, body: &str) -> Result<String> {
    let mut cmd = gh(root);
    cmd.args(["pr", "comment", &number.to_string(), "--body-file", "-"]);
    run_gh(cmd, Some(body))
}

/// Revue : `approve`, `request-changes` ou `comment`.
pub fn pr_review(root: &Path, number: u32, event: &str, body: &str) -> Result<String> {
    if !matches!(event, "approve" | "request-changes" | "comment") {
        return Err(GitError::Failed(format!("revue inconnue : {event}")));
    }
    let mut cmd = gh(root);
    cmd.args(["pr", "review", &number.to_string(), &format!("--{event}")]);
    if body.trim().is_empty() {
        return run_gh(cmd, None);
    }
    cmd.args(["--body-file", "-"]);
    run_gh(cmd, Some(body))
}

/// Bascule sur la branche de la PR (créée localement au besoin).
pub fn pr_checkout(root: &Path, number: u32) -> Result<String> {
    let mut cmd = gh(root);
    cmd.args(["pr", "checkout", &number.to_string()]);
    run_gh(cmd, None)
}
