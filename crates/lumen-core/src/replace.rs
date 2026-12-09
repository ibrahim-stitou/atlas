//! Remplacer dans plusieurs fichiers, avec les mêmes options que la recherche.

use std::path::PathBuf;

use regex::{NoExpand, Regex, RegexBuilder};
use serde::Serialize;

use crate::SearchOptions;

#[derive(Debug, thiserror::Error)]
pub enum ReplaceError {
    #[error("expression invalide : {0}")]
    Pattern(String),
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct ReplaceResult {
    /// Fichiers effectivement modifiés.
    pub files: Vec<String>,
    pub replacements: usize,
    /// Fichiers non modifiés à cause d'une erreur (chemin, message).
    pub failed: Vec<(String, String)>,
}

/// Regex équivalente à la recherche : texte littéral échappé, mot entier, casse.
pub fn build_regex(opts: &SearchOptions) -> Result<Regex, ReplaceError> {
    let mut pattern = if opts.regex {
        opts.query.clone()
    } else {
        regex::escape(&opts.query)
    };
    if opts.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    RegexBuilder::new(&pattern)
        .case_insensitive(!opts.case_sensitive)
        .multi_line(true)
        .build()
        .map_err(|e| ReplaceError::Pattern(e.to_string()))
}

/// Remplace dans le texte ; en mode regex, `$1` et `${nom}` désignent les groupes.
pub fn replace_text(re: &Regex, text: &str, replacement: &str, expand: bool) -> (String, usize) {
    let count = re.find_iter(text).count();
    if count == 0 {
        return (text.to_owned(), 0);
    }
    let out = if expand {
        re.replace_all(text, replacement).into_owned()
    } else {
        re.replace_all(text, NoExpand(replacement)).into_owned()
    };
    (out, count)
}

/// Remplace dans chacun des `paths` (écriture atomique, fins de ligne intactes).
pub fn replace_in_files(
    paths: &[PathBuf],
    opts: &SearchOptions,
    replacement: &str,
) -> Result<ReplaceResult, ReplaceError> {
    let re = build_regex(opts)?;
    let mut result = ReplaceResult::default();
    for path in paths {
        let shown = path.to_string_lossy().into_owned();
        let text = match crate::read_text(path) {
            Ok(t) => t,
            Err(e) => {
                result.failed.push((shown, e.to_string()));
                continue;
            }
        };
        let (next, count) = replace_text(&re, &text, replacement, opts.regex);
        if count == 0 {
            continue;
        }
        match crate::write_text(path, &next) {
            Ok(()) => {
                result.files.push(shown);
                result.replacements += count;
            }
            Err(e) => result.failed.push((shown, e.to_string())),
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opts(query: &str, regex: bool, whole_word: bool, case_sensitive: bool) -> SearchOptions {
        SearchOptions {
            query: query.into(),
            regex,
            whole_word,
            case_sensitive,
            max_results: 100,
        }
    }

    #[test]
    fn literal_text_is_escaped_and_not_expanded() {
        let re = build_regex(&opts("a.b", false, false, true)).unwrap();
        let (out, n) = replace_text(&re, "a.b axb a.b", "$1", false);
        assert_eq!((out.as_str(), n), ("$1 axb $1", 2));
    }

    #[test]
    fn whole_word_and_case() {
        let re = build_regex(&opts("foo", false, true, false)).unwrap();
        let (out, n) = replace_text(&re, "Foo food foo_x foo", "bar", false);
        assert_eq!((out.as_str(), n), ("bar food foo_x bar", 2));
    }

    #[test]
    fn regex_groups_and_crlf_preserved() {
        let re = build_regex(&opts(r"(\w+)\(\)", true, false, true)).unwrap();
        let (out, n) = replace_text(&re, "un()\r\ndeux()\r\n", "appel_$1()", true);
        assert_eq!((out.as_str(), n), ("appel_un()\r\nappel_deux()\r\n", 2));
    }

    #[test]
    fn files_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.txt");
        let b = dir.path().join("b.txt");
        std::fs::write(&a, "x = ancien;\r\n").unwrap();
        std::fs::write(&b, "rien\n").unwrap();
        let r = replace_in_files(
            &[a.clone(), b.clone()],
            &opts("ancien", false, false, true),
            "nouveau",
        )
        .unwrap();
        assert_eq!((r.files.len(), r.replacements), (1, 1));
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "x = nouveau;\r\n");
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "rien\n");
        assert!(build_regex(&opts("(", true, false, true)).is_err());
    }
}
