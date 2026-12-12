//! Recherche dans le workspace, avec les bibliothèques de ripgrep :
//! parcours parallèle qui respecte `.gitignore`, détection des binaires, arrêt anticipé.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use grep_matcher::Matcher;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::sinks::UTF8;
use grep_searcher::{BinaryDetection, SearcherBuilder};
use ignore::{WalkBuilder, WalkState};
use serde::{Deserialize, Serialize};

/// Plafond de l'ouverture rapide : au-delà, le workspace est trop gros pour tout lister.
pub const MAX_LISTED_FILES: usize = 100_000;
const MAX_LINE_PREVIEW: usize = 240;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileItem {
    pub path: String,
    /// Chemin relatif à la racine, séparateur `/`.
    pub rel: String,
}

pub(crate) fn walker(root: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .require_git(false)
        .filter_entry(|e| e.file_name() != ".git");
    builder
}

pub(crate) fn relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Tous les fichiers du workspace (hors ignorés), triés par chemin relatif.
pub fn list_files(root: &Path) -> Vec<FileItem> {
    let mut files: Vec<FileItem> = walker(root)
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .take(MAX_LISTED_FILES)
        .map(|e| FileItem {
            path: e.path().to_string_lossy().into_owned(),
            rel: relative(root, e.path()),
        })
        .collect();
    files.sort_by(|a, b| a.rel.cmp(&b.rel));
    files
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default = "default_max_results")]
    pub max_results: usize,
}

fn default_max_results() -> usize {
    2_000
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub rel: String,
    /// Numéro de ligne, à partir de 1.
    pub line: u64,
    /// Colonne en caractères, à partir de 0.
    pub column: usize,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub matches: Vec<SearchMatch>,
    /// Vrai si la limite de résultats a été atteinte.
    pub truncated: bool,
}

#[derive(Debug, thiserror::Error)]
#[error("expression invalide : {0}")]
pub struct SearchError(String);

pub fn search(root: &Path, opts: &SearchOptions) -> Result<SearchResult, SearchError> {
    if opts.query.is_empty() {
        return Ok(SearchResult {
            matches: Vec::new(),
            truncated: false,
        });
    }
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(!opts.case_sensitive)
        .fixed_strings(!opts.regex)
        .word(opts.whole_word)
        .build(&opts.query)
        .map_err(|e| SearchError(e.to_string()))?;

    let max = opts.max_results.max(1);
    let found = Arc::new(Mutex::new(Vec::<SearchMatch>::new()));
    let count = Arc::new(AtomicUsize::new(0));
    let truncated = Arc::new(AtomicBool::new(false));

    walker(root).build_parallel().run(|| {
        let matcher = matcher.clone();
        let found = Arc::clone(&found);
        let count = Arc::clone(&count);
        let truncated = Arc::clone(&truncated);
        let mut searcher = SearcherBuilder::new()
            .binary_detection(BinaryDetection::quit(0))
            .line_number(true)
            .build();
        Box::new(move |entry| {
            if truncated.load(Ordering::Relaxed) {
                return WalkState::Quit;
            }
            let Ok(entry) = entry else {
                return WalkState::Continue;
            };
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                return WalkState::Continue;
            }
            let path = entry.path();
            let mut local = Vec::new();
            let _ = searcher.search_path(
                &matcher,
                path,
                UTF8(|line_number, line| {
                    let column = matcher
                        .find(line.as_bytes())
                        .ok()
                        .flatten()
                        .map_or(0, |m| line[..m.start()].chars().count());
                    let trimmed = line.trim_end_matches(['\r', '\n']);
                    local.push(SearchMatch {
                        path: path.to_string_lossy().into_owned(),
                        rel: relative(root, path),
                        line: line_number,
                        column,
                        text: trimmed.chars().take(MAX_LINE_PREVIEW).collect(),
                    });
                    Ok(count.fetch_add(1, Ordering::Relaxed) + 1 < max)
                }),
            );
            if !local.is_empty() {
                found.lock().unwrap().extend(local);
            }
            if count.load(Ordering::Relaxed) >= max {
                truncated.store(true, Ordering::Relaxed);
                return WalkState::Quit;
            }
            WalkState::Continue
        })
    });

    let mut matches = std::mem::take(&mut *found.lock().unwrap());
    matches.sort_by(|a, b| a.rel.cmp(&b.rel).then(a.line.cmp(&b.line)));
    matches.truncate(max);
    Ok(SearchResult {
        matches,
        truncated: truncated.load(Ordering::Relaxed),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn workspace() -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        fs::create_dir_all(r.join("src")).unwrap();
        fs::create_dir_all(r.join("node_modules/pkg")).unwrap();
        fs::write(r.join(".gitignore"), "node_modules/\n").unwrap();
        fs::write(
            r.join("src/main.rs"),
            "fn main() {\n    let été = Hello::new();\n}\n",
        )
        .unwrap();
        fs::write(r.join("src/lib.rs"), "pub struct Hello;\n// hello again\n").unwrap();
        fs::write(r.join("node_modules/pkg/index.js"), "Hello").unwrap();
        fs::write(r.join("image.bin"), [b'H', b'e', b'l', b'l', b'o', 0, 1]).unwrap();
        t
    }

    fn opts(query: &str) -> SearchOptions {
        SearchOptions {
            query: query.into(),
            case_sensitive: false,
            regex: false,
            whole_word: false,
            max_results: 100,
        }
    }

    #[test]
    fn lists_files_without_ignored_ones() {
        let t = workspace();
        let rels: Vec<_> = list_files(t.path()).into_iter().map(|f| f.rel).collect();
        assert_eq!(
            rels,
            [".gitignore", "image.bin", "src/lib.rs", "src/main.rs"]
        );
    }

    #[test]
    fn finds_matches_case_insensitive_with_char_column() {
        let t = workspace();
        let res = search(t.path(), &opts("hello")).unwrap();
        let hits: Vec<_> = res
            .matches
            .iter()
            .map(|m| (m.rel.as_str(), m.line, m.column))
            .collect();
        // node_modules ignoré, fichier binaire ignoré ; colonne comptée en caractères (« été »).
        assert_eq!(
            hits,
            [
                ("src/lib.rs", 1, 11),
                ("src/lib.rs", 2, 3),
                ("src/main.rs", 2, 14)
            ]
        );
        assert!(!res.truncated);
    }

    #[test]
    fn respects_case_regex_and_limit() {
        let t = workspace();
        let mut o = opts("Hello");
        o.case_sensitive = true;
        assert_eq!(search(t.path(), &o).unwrap().matches.len(), 2);

        let mut o = opts(r"struct \w+;");
        o.regex = true;
        assert_eq!(search(t.path(), &o).unwrap().matches.len(), 1);

        let mut o = opts("hello");
        o.max_results = 1;
        let res = search(t.path(), &o).unwrap();
        assert_eq!(res.matches.len(), 1);
        assert!(res.truncated);
    }

    #[test]
    fn literal_mode_escapes_regex_characters() {
        let t = workspace();
        assert!(
            search(t.path(), &opts("Hello::new()"))
                .unwrap()
                .matches
                .len()
                == 1
        );
    }
}
