//! Correcteur orthographique (dictionnaires Hunspell intégrés : français et anglais).
//!
//! Les dictionnaires sont analysés au premier usage, une fois pour toutes, hors du thread de
//! l'interface. Un mot est accepté dès qu'une des langues demandées le connaît.

use std::sync::OnceLock;

use spellbook::Dictionary;

use crate::{CmdResult, blocking, err};

static FR: OnceLock<Option<Dictionary>> = OnceLock::new();
static EN: OnceLock<Option<Dictionary>> = OnceLock::new();

fn dictionary(lang: &str) -> Option<&'static Dictionary> {
    let (cell, aff, dic) = match lang {
        "fr" => (
            &FR,
            include_str!("../dictionaries/fr.aff"),
            include_str!("../dictionaries/fr.dic"),
        ),
        "en" => (
            &EN,
            include_str!("../dictionaries/en_US.aff"),
            include_str!("../dictionaries/en_US.dic"),
        ),
        _ => return None,
    };
    cell.get_or_init(|| Dictionary::new(aff, dic).ok()).as_ref()
}

fn dictionaries(langs: &[String]) -> Vec<&'static Dictionary> {
    langs.iter().filter_map(|l| dictionary(l)).collect()
}

/// Mot connu d'au moins un dictionnaire ; un mot composé (trait d'union) l'est si chaque partie l'est.
fn known(dicts: &[&Dictionary], word: &str) -> bool {
    let word = word.trim_matches(|c: char| c == '\'' || c == '’');
    if word.is_empty() || dicts.iter().any(|d| d.check(word)) {
        return true;
    }
    // Apostrophe typographique : les dictionnaires n'en connaissent parfois qu'une forme.
    if word.contains('’') && dicts.iter().any(|d| d.check(&word.replace('’', "'"))) {
        return true;
    }
    word.contains('-')
        && word
            .split('-')
            .all(|p| p.is_empty() || dicts.iter().any(|d| d.check(p)))
}

fn unknown_words(words: Vec<String>, langs: &[String]) -> Vec<String> {
    let dicts = dictionaries(langs);
    if dicts.is_empty() {
        return Vec::new();
    }
    words.into_iter().filter(|w| !known(&dicts, w)).collect()
}

fn suggestions(word: &str, langs: &[String], max: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for d in dictionaries(langs) {
        let mut found = Vec::new();
        d.suggest(word, &mut found);
        for s in found {
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    out.truncate(max);
    out
}

/// Mots inconnus parmi `words` (langues : "fr", "en").
#[tauri::command]
pub async fn spell_check(words: Vec<String>, langs: Vec<String>) -> CmdResult<Vec<String>> {
    blocking(move || unknown_words(words, &langs)).await
}

/// Corrections proposées pour un mot inconnu.
#[tauri::command]
pub async fn spell_suggest(word: String, langs: Vec<String>) -> CmdResult<Vec<String>> {
    blocking(move || suggestions(&word, &langs, 8))
        .await
        .map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn langs() -> Vec<String> {
        vec!["fr".into(), "en".into()]
    }

    #[test]
    fn reconnait_le_francais_et_l_anglais() {
        let words = [
            "bonjour",
            "dictionnaire",
            "écrivions",
            "l'éditeur",
            "l’éditeur",
            "peut-être",
            "Remplacer",
            "the",
            "doesn't",
            "settings",
            "orthographe",
        ];
        let unknown = unknown_words(words.iter().map(|w| w.to_string()).collect(), &langs());
        assert!(unknown.is_empty(), "{unknown:?}");
    }

    #[test]
    fn signale_les_fautes_et_propose() {
        let unknown = unknown_words(
            vec!["dictionaire".into(), "recieve".into(), "maison".into()],
            &langs(),
        );
        assert_eq!(unknown, vec!["dictionaire", "recieve"]);
        assert!(suggestions("dictionaire", &langs(), 8).contains(&"dictionnaire".to_string()));
        assert!(suggestions("recieve", &["en".to_string()], 8).contains(&"receive".to_string()));
    }

    #[test]
    fn langue_inconnue_n_invente_rien() {
        assert!(unknown_words(vec!["xyzzy".into()], &["de".to_string()]).is_empty());
    }
}
