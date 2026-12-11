//! Historique des commits, fichiers d'un commit, contenu d'un fichier à une révision.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::{GitError, Result, git, run, text};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    /// Secondes depuis l'époque Unix (date d'auteur).
    pub time: i64,
    /// Références qui pointent sur le commit (`HEAD -> main`, `origin/main`, `tag: v1`…).
    pub refs: Vec<String>,
    pub subject: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogQuery {
    #[serde(default)]
    pub skip: usize,
    pub limit: usize,
    /// Historique d'un seul fichier (chemin relatif à la racine), renommages suivis.
    pub path: Option<String>,
    /// Toutes les branches et étiquettes, pas seulement HEAD.
    #[serde(default)]
    pub all: bool,
}

const FORMAT: &str = "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e";

pub fn log(root: &Path, query: &LogQuery) -> Result<Vec<Commit>> {
    let mut cmd = git(root);
    cmd.args(["log", FORMAT, "--no-color"])
        .arg(format!("--max-count={}", query.limit.max(1)))
        .arg(format!("--skip={}", query.skip));
    match &query.path {
        Some(path) => {
            cmd.args(["--follow", "--"]).arg(path);
        }
        None => {
            cmd.arg("--topo-order");
            if query.all {
                cmd.args(["--branches", "--tags", "--remotes", "HEAD"]);
            }
        }
    }
    match run(cmd) {
        Ok(out) => Ok(parse_log(&text(out))),
        // Dépôt sans commit.
        Err(GitError::Failed(msg)) if msg.contains("does not have any commits") => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

pub fn parse_log(out: &str) -> Vec<Commit> {
    out.split('\x1e')
        .map(|r| r.trim_start_matches(['\n', '\r']))
        .filter(|r| !r.is_empty())
        .filter_map(|record| {
            let f: Vec<&str> = record.split('\x1f').collect();
            if f.len() < 7 {
                return None;
            }
            Some(Commit {
                hash: f[0].to_owned(),
                parents: f[1].split_whitespace().map(str::to_owned).collect(),
                author: f[2].to_owned(),
                email: f[3].to_owned(),
                time: f[4].trim().parse().unwrap_or(0),
                refs: f[5]
                    .split(", ")
                    .filter(|r| !r.is_empty())
                    .map(str::to_owned)
                    .collect(),
                subject: f[6..].join("\x1f").trim_end().to_owned(),
            })
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ChangedFile {
    /// `A`, `M`, `D`, `R`, `C`, `T`.
    pub status: char,
    pub path: String,
    pub from: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    /// Message complet.
    pub message: String,
    pub committer: String,
    pub commit_time: i64,
    /// Parent auquel les fichiers sont comparés (le premier), `None` pour un commit racine.
    pub base: Option<String>,
    pub files: Vec<ChangedFile>,
}

/// Message et fichiers modifiés d'un commit (par rapport à son premier parent).
pub fn commit_detail(root: &Path, hash: &str) -> Result<CommitDetail> {
    let mut cmd = git(root);
    cmd.args(["show", "-s", "--format=%P%x1f%cn%x1f%ct%x1f%B", hash]);
    let head = text(run(cmd)?);
    let mut f = head.splitn(4, '\x1f');
    let parents = f.next().unwrap_or_default();
    let committer = f.next().unwrap_or_default().to_owned();
    let commit_time = f.next().unwrap_or_default().trim().parse().unwrap_or(0);
    let message = f.next().unwrap_or_default().trim_end().to_owned();
    let base = parents.split_whitespace().next().map(str::to_owned);

    let mut cmd = git(root);
    match &base {
        Some(parent) => cmd.args(["diff", "--name-status", "-M", "-z", parent, hash]),
        None => cmd.args([
            "diff-tree",
            "--root",
            "-r",
            "--name-status",
            "-M",
            "-z",
            hash,
        ]),
    };
    let files = parse_name_status(&text(run(cmd)?));
    Ok(CommitDetail {
        message,
        committer,
        commit_time,
        base,
        files,
    })
}

/// Fichiers modifiés entre deux révisions.
pub fn diff_files(root: &Path, from: &str, to: &str) -> Result<Vec<ChangedFile>> {
    let mut cmd = git(root);
    cmd.args(["diff", "--name-status", "-M", "-z", from, to]);
    Ok(parse_name_status(&text(run(cmd)?)))
}

/// Analyse `--name-status -z` : `M\0chemin\0`, `R100\0ancien\0nouveau\0`.
pub fn parse_name_status(out: &str) -> Vec<ChangedFile> {
    let mut files = Vec::new();
    let mut fields = out.split('\0').filter(|f| !f.is_empty());
    while let Some(code) = fields.next() {
        // diff-tree peut commencer par le hash du commit.
        if code.len() >= 40 && code.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let status = code.chars().next().unwrap_or('M');
        if matches!(status, 'R' | 'C') {
            let from = fields.next().unwrap_or_default().to_owned();
            let path = fields.next().unwrap_or_default().to_owned();
            files.push(ChangedFile {
                status,
                path,
                from: Some(from),
            });
        } else {
            let path = fields.next().unwrap_or_default().to_owned();
            files.push(ChangedFile {
                status,
                path,
                from: None,
            });
        }
    }
    files
}

/// Contenu d'un fichier à une révision (`rev` vide : l'index), `None` s'il n'y existe pas.
pub fn show_text(root: &Path, rev: &str, path: &str) -> Result<Option<String>> {
    let mut cmd = git(root);
    cmd.arg("show").arg(format!("{rev}:{path}"));
    match run(cmd) {
        Ok(out) => Ok(Some(text(out))),
        Err(GitError::Failed(_)) => Ok(None),
        Err(e) => Err(e),
    }
}

/// Fichier et nombre de commits qui l'ont modifié.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Churn {
    pub path: String,
    pub commits: usize,
}

/// Fichiers les plus souvent modifiés dans les `max_commits` derniers commits,
/// chemins relatifs au dossier `root` (sous-dossier d'un dépôt compris). Vide hors dépôt.
pub fn churn(root: &Path, max_commits: usize, limit: usize) -> Vec<Churn> {
    let mut cmd = git(root);
    cmd.args([
        "log",
        "--no-merges",
        "--name-only",
        "--relative",
        "--format=",
    ])
    .arg(format!("-n{max_commits}"));
    run(cmd)
        .map(text)
        .map(|out| parse_churn(&out, limit))
        .unwrap_or_default()
}

pub fn parse_churn(out: &str, limit: usize) -> Vec<Churn> {
    let mut counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for line in out.lines().map(str::trim).filter(|l| !l.is_empty()) {
        *counts.entry(line).or_default() += 1;
    }
    let mut list: Vec<Churn> = counts
        .into_iter()
        .map(|(path, commits)| Churn {
            path: path.to_owned(),
            commits,
        })
        .collect();
    list.sort_by(|a, b| b.commits.cmp(&a.commits).then(a.path.cmp(&b.path)));
    list.truncate(limit);
    list
}

#[cfg(test)]
mod tests {
    #[test]
    fn churn_counts_and_sorts() {
        let out = "src/a.rs
README.md

src/a.rs

src/b.rs
src/a.rs
README.md
";
        let list = super::parse_churn(out, 2);
        assert_eq!(list.len(), 2);
        assert_eq!((list[0].path.as_str(), list[0].commits), ("src/a.rs", 3));
        assert_eq!((list[1].path.as_str(), list[1].commits), ("README.md", 2));
    }

    use super::*;

    #[test]
    fn parses_log_records() {
        let out = "aaa\x1fbbb ccc\x1fAnne\x1fa@x.fr\x1f1700000000\x1fHEAD -> main, tag: v1\x1fFusion\x1e\n\
                   bbb\x1f\x1fBob\x1fb@x.fr\x1f1690000000\x1f\x1fPremier\x1e\n";
        let commits = parse_log(out);
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].parents, vec!["bbb", "ccc"]);
        assert_eq!(commits[0].refs, vec!["HEAD -> main", "tag: v1"]);
        assert_eq!(commits[0].subject, "Fusion");
        assert!(commits[1].parents.is_empty() && commits[1].refs.is_empty());
        assert_eq!(commits[1].time, 1_690_000_000);
    }

    #[test]
    fn parses_name_status() {
        let files = parse_name_status("M\0a.rs\0R087\0old.rs\0new.rs\0D\0b.rs\0");
        assert_eq!(files.len(), 3);
        assert_eq!(files[1].from.as_deref(), Some("old.rs"));
        assert_eq!(files[1].path, "new.rs");
        assert_eq!(files[2].status, 'D');
    }
}
