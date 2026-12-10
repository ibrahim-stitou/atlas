//! Blame : commit, auteur et date de chaque ligne, contenu non enregistré compris.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use crate::{Result, git, run_input, text};

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
pub struct BlameCommit {
    pub hash: String,
    pub author: String,
    pub email: String,
    pub time: i64,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
pub struct Blame {
    pub commits: Vec<BlameCommit>,
    /// Pour chaque ligne (à partir de 0), l'indice de son commit dans `commits`.
    pub lines: Vec<u32>,
}

/// Le hash des lignes pas encore validées.
pub const UNCOMMITTED: &str = "0000000000000000000000000000000000000000";

/// Blame de `path` (relatif à `root`) d'après `contents`, le texte de l'éditeur.
pub fn blame(root: &Path, path: &str, contents: &str) -> Result<Blame> {
    let mut cmd = git(root);
    cmd.args(["blame", "--porcelain", "--contents", "-", "--"])
        .arg(path);
    Ok(parse_porcelain(&text(run_input(cmd, contents.as_bytes())?)))
}

pub fn parse_porcelain(out: &str) -> Blame {
    let mut blame = Blame::default();
    let mut index: HashMap<String, u32> = HashMap::new();
    let mut current: Option<u32> = None;
    for line in out.lines() {
        if line.starts_with('\t') {
            continue;
        }
        let mut parts = line.split(' ');
        let first = parts.next().unwrap_or_default();
        if first.len() == 40 && first.bytes().all(|b| b.is_ascii_hexdigit()) {
            // <hash> <ligne d'origine> <ligne finale> [<nombre>]
            let final_line: usize = parts.nth(1).and_then(|n| n.parse().ok()).unwrap_or(0);
            let id = *index.entry(first.to_owned()).or_insert_with(|| {
                blame.commits.push(BlameCommit {
                    hash: first.to_owned(),
                    ..Default::default()
                });
                (blame.commits.len() - 1) as u32
            });
            current = Some(id);
            if final_line > 0 {
                if blame.lines.len() < final_line {
                    blame.lines.resize(final_line, 0);
                }
                blame.lines[final_line - 1] = id;
            }
            continue;
        }
        let Some(id) = current else { continue };
        let c = &mut blame.commits[id as usize];
        let value = line.split_once(' ').map_or("", |(_, v)| v);
        match first {
            "author" => c.author = value.to_owned(),
            "author-mail" => c.email = value.trim_matches(['<', '>']).to_owned(),
            "author-time" => c.time = value.parse().unwrap_or(0),
            "summary" => c.summary = value.to_owned(),
            _ => {}
        }
    }
    blame
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_output() {
        let a = "a".repeat(40);
        let out = format!(
            "{a} 1 1 2\nauthor Anne\nauthor-mail <a@x.fr>\nauthor-time 1700000000\nsummary Premier\nfilename f\n\tun\n\
             {a} 2 2\n\tdeux\n\
             {UNCOMMITTED} 3 3 1\nauthor Not Committed Yet\nauthor-time 1800000000\nsummary Version of f from -\n\ttrois\n"
        );
        let b = parse_porcelain(&out);
        assert_eq!(b.lines, vec![0, 0, 1]);
        assert_eq!(b.commits[0].author, "Anne");
        assert_eq!(b.commits[0].email, "a@x.fr");
        assert_eq!(b.commits[0].summary, "Premier");
        assert_eq!(b.commits[1].hash, UNCOMMITTED);
    }
}
