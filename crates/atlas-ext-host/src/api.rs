//! API 0.1.1 côté hôte : fenêtre, éditeur, fichiers du projet, terminal, vues (imports), et
//! conversions JSON des types partagés avec Atlas (positions façon LSP).

use std::path::Path;
use std::time::Instant;

use serde_json::{Value, json};

use crate::atlas::api::types::{
    CodeAction, CompletionItem, CompletionKind, Decoration, DecorationStyle, Document, PickItem,
    Position, Range, TextEdit, TreeItem,
};
use crate::atlas::api::{editor, terminal, types, views, window, workspace};
use crate::{State, level_name};

/// Fichiers parcourus au plus par `find-files`, et résultats au plus.
const FIND_SCAN_LIMIT: usize = 200_000;
const FIND_MAX: u32 = 1000;
/// Décorations au plus par appel, page d'un panneau au plus.
const DECORATIONS_MAX: usize = 5000;
const PANEL_MAX: usize = 2 << 20;

// ── Conversions JSON (format d'Atlas, positions façon LSP) ──────────────────

pub fn position_json(p: &Position) -> Value {
    json!({ "line": p.line, "character": p.character })
}

pub fn range_json(r: &Range) -> Value {
    json!({ "start": position_json(&r.start), "end": position_json(&r.end) })
}

pub fn edit_json(e: &TextEdit) -> Value {
    json!({ "range": range_json(&e.range), "newText": e.new_text })
}

fn u32_of(v: &Value) -> Result<u32, String> {
    v.as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| format!("nombre attendu : {v}"))
}

pub fn position_of(v: &Value) -> Result<Position, String> {
    Ok(Position {
        line: u32_of(&v["line"])?,
        character: u32_of(&v["character"])?,
    })
}

pub fn range_of(v: &Value) -> Result<Range, String> {
    Ok(Range {
        start: position_of(&v["start"])?,
        end: position_of(&v["end"])?,
    })
}

pub fn document_of(v: &Value) -> Result<Document, String> {
    let s = |k: &str| {
        v[k].as_str()
            .map(String::from)
            .ok_or_else(|| format!("document : « {k} » manquant"))
    };
    Ok(Document {
        path: s("path")?,
        language: s("language")?,
        text: s("text")?,
    })
}

fn kind_name(k: CompletionKind) -> &'static str {
    match k {
        CompletionKind::Text => "text",
        CompletionKind::Keyword => "keyword",
        CompletionKind::Function => "function",
        CompletionKind::Variable => "variable",
        CompletionKind::Class => "class",
        CompletionKind::Property => "property",
        CompletionKind::Constant => "constant",
        CompletionKind::Snippet => "snippet",
    }
}

fn clip(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

pub fn completion_json(c: &CompletionItem) -> Value {
    json!({
        "label": clip(&c.label, 200),
        "kind": kind_name(c.kind),
        "detail": c.detail.as_deref().map(|d| clip(d, 500)),
        "insertText": c.insert_text,
    })
}

pub fn action_json(a: &CodeAction) -> Value {
    json!({
        "title": clip(&a.title, 200),
        "edits": a.edits.iter().map(edit_json).collect::<Vec<_>>(),
        "command": a.command,
    })
}

pub fn tree_item_json(t: &TreeItem) -> Value {
    json!({
        "id": t.id,
        "label": clip(&t.label, 300),
        "description": t.description.as_deref().map(|d| clip(d, 300)),
        "tooltip": t.tooltip.as_deref().map(|d| clip(d, 2000)),
        "expandable": t.expandable,
        "command": t.command,
    })
}

fn decoration_json(d: &Decoration) -> Value {
    let style = match d.style {
        DecorationStyle::Highlight => "highlight",
        DecorationStyle::Underline => "underline",
        DecorationStyle::Faded => "faded",
    };
    json!({
        "range": range_json(&d.range),
        "style": style,
        "hover": d.hover.as_deref().map(|h| clip(h, 2000)),
        "after": d.after.as_deref().map(|a| clip(a, 200)),
    })
}

fn option_string(v: Value) -> Option<String> {
    v.as_str().map(String::from)
}

// ── Motifs de fichiers ──────────────────────────────────────────────────────

/// `{a,b}` développé : `**/*.{ts,js}` → `**/*.ts`, `**/*.js`.
fn expand_braces(pattern: &str) -> Vec<String> {
    let Some(open) = pattern.find('{') else {
        return vec![pattern.to_string()];
    };
    let Some(close) = pattern[open..].find('}').map(|i| open + i) else {
        return vec![pattern.to_string()];
    };
    pattern[open + 1..close]
        .split(',')
        .flat_map(|alt| {
            expand_braces(&format!(
                "{}{alt}{}",
                &pattern[..open],
                &pattern[close + 1..]
            ))
        })
        .collect()
}

fn segment_match(pattern: &[char], name: &[char]) -> bool {
    match (pattern.first(), name.first()) {
        (None, None) => true,
        (Some('*'), _) => {
            segment_match(&pattern[1..], name)
                || (!name.is_empty() && segment_match(pattern, &name[1..]))
        }
        (Some('?'), Some(_)) => segment_match(&pattern[1..], &name[1..]),
        (Some(p), Some(n)) => p == n && segment_match(&pattern[1..], &name[1..]),
        _ => false,
    }
}

fn parts_match(pattern: &[&str], path: &[&str]) -> bool {
    match pattern.first() {
        None => path.is_empty(),
        Some(&"**") => {
            parts_match(&pattern[1..], path)
                || (!path.is_empty() && parts_match(pattern, &path[1..]))
        }
        Some(p) => {
            !path.is_empty()
                && segment_match(
                    &p.chars().collect::<Vec<_>>(),
                    &path[0].chars().collect::<Vec<_>>(),
                )
                && parts_match(&pattern[1..], &path[1..])
        }
    }
}

/// Le chemin relatif `path` (séparateurs `/`) correspond-il au motif ? Sans `/`, le motif porte sur
/// le nom du fichier, où qu'il soit (`*.md`).
pub fn glob_match(pattern: &str, path: &str) -> bool {
    expand_braces(pattern).iter().any(|p| {
        let p = if p.contains('/') {
            p.clone()
        } else {
            format!("**/{p}")
        };
        let pattern: Vec<&str> = p.split('/').filter(|s| !s.is_empty()).collect();
        let path: Vec<&str> = path.split('/').collect();
        parts_match(&pattern, &path)
    })
}

/// Fichiers de `root` qui correspondent au motif, triés ; liens symboliques non suivis.
pub fn find_files(root: &Path, pattern: &str, max: usize) -> Vec<String> {
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    let mut scanned = 0;
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            scanned += 1;
            if scanned > FIND_SCAN_LIMIT || found.len() >= max {
                break;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                let name = entry.file_name();
                if !matches!(name.to_str(), Some(".git" | "node_modules" | "target")) {
                    stack.push(path);
                }
            } else if kind.is_file()
                && let Ok(rel) = path.strip_prefix(root)
            {
                let rel = rel.to_string_lossy().replace('\\', "/");
                if glob_match(pattern, &rel) {
                    found.push(rel);
                }
            }
        }
    }
    found.sort();
    found
}

// ── Imports ─────────────────────────────────────────────────────────────────

impl window::Host for State {
    fn show_message(&mut self, level: types::Level, message: String) {
        let level = level_name(level);
        // Un message démesuré ne doit pas inonder l'interface.
        let message: String = message.chars().take(2000).collect();
        (self.notify)(json!({
            "method": "showMessage",
            "params": { "extension": self.extension, "level": level, "message": message },
        }));
    }

    fn ask(
        &mut self,
        level: types::Level,
        message: String,
        choices: Vec<String>,
    ) -> Option<String> {
        let params = json!({
            "level": level_name(level),
            "message": clip(&message, 2000),
            "choices": choices.iter().take(5).map(|c| clip(c, 60)).collect::<Vec<_>>(),
        });
        self.ask("window.ask", params).ok().and_then(option_string)
    }

    fn quick_pick(&mut self, placeholder: String, items: Vec<PickItem>) -> Option<String> {
        let items: Vec<Value> = items
            .iter()
            .take(5000)
            .map(|i| json!({ "id": i.id, "label": clip(&i.label, 300), "detail": i.detail.as_deref().map(|d| clip(d, 300)) }))
            .collect();
        let params = json!({ "placeholder": clip(&placeholder, 200), "items": items });
        self.ask("window.quickPick", params)
            .ok()
            .and_then(option_string)
    }

    fn input_box(&mut self, prompt: String, value: String) -> Option<String> {
        let params = json!({ "prompt": clip(&prompt, 200), "value": clip(&value, 10_000) });
        self.ask("window.inputBox", params)
            .ok()
            .and_then(option_string)
    }

    fn set_status(&mut self, text: Option<String>, tooltip: Option<String>) {
        (self.notify)(json!({
            "method": "setStatus",
            "params": {
                "extension": self.extension,
                "text": text.as_deref().map(|t| clip(t, 80)),
                "tooltip": tooltip.as_deref().map(|t| clip(t, 500)),
            },
        }));
    }
}

impl State {
    /// Fichier existant du projet (chemin relatif) → chemin complet.
    fn project_file(&self, path: &str) -> Result<std::path::PathBuf, String> {
        let full = self.project_path(path)?;
        self.check_inside(&full)?;
        Ok(full)
    }
}

impl editor::Host for State {
    fn active_file(&mut self) -> Result<Option<String>, String> {
        self.allow("workspace:read")?;
        Ok(self
            .ask("editor.activeFile", json!({}))?
            .as_str()
            .map(String::from))
    }

    fn selection(&mut self) -> Result<Option<String>, String> {
        self.allow("workspace:read")?;
        Ok(self
            .ask("editor.selection", json!({}))?
            .as_str()
            .map(String::from))
    }

    fn replace_selection(&mut self, text: String) -> Result<(), String> {
        self.allow("workspace:write")?;
        self.ask("editor.replaceSelection", json!({ "text": text }))
            .map(|_| ())
    }

    fn active_document(&mut self) -> Result<Option<Document>, String> {
        self.allow("workspace:read")?;
        let doc = self.ask("editor.activeDocument", json!({}))?;
        if doc.is_null() {
            return Ok(None);
        }
        document_of(&doc).map(Some)
    }

    fn apply_edits(&mut self, path: String, edits: Vec<TextEdit>) -> Result<(), String> {
        self.allow("workspace:write")?;
        let full = self.project_file(&path)?;
        let edits: Vec<Value> = edits.iter().map(edit_json).collect();
        self.ask("editor.applyEdits", json!({ "path": full, "edits": edits }))
            .map(|_| ())
    }

    fn set_decorations(
        &mut self,
        path: String,
        key: String,
        decorations: Vec<Decoration>,
    ) -> Result<(), String> {
        let full = self.project_file(&path)?;
        if decorations.len() > DECORATIONS_MAX {
            return Err(format!("{DECORATIONS_MAX} décorations au plus"));
        }
        (self.notify)(json!({
            "method": "setDecorations",
            "params": {
                "extension": self.extension,
                "path": full,
                "key": clip(&key, 100),
                "decorations": decorations.iter().map(decoration_json).collect::<Vec<_>>(),
            },
        }));
        Ok(())
    }

    fn open_file(&mut self, path: String, line: Option<u32>) -> Result<(), String> {
        let full = self.project_file(&path)?;
        self.ask("editor.openFile", json!({ "path": full, "line": line }))
            .map(|_| ())
    }
}

impl workspace::Host for State {
    fn read_file(&mut self, path: String) -> Result<String, String> {
        self.allow("workspace:read")?;
        let full = self.project_file(&path)?;
        std::fs::read_to_string(&full).map_err(|e| format!("{path} : {e}"))
    }

    fn write_file(&mut self, path: String, text: String) -> Result<(), String> {
        self.allow("workspace:write")?;
        let full = self.project_path(&path)?;
        let dir = full.parent().ok_or("chemin refusé")?;
        std::fs::create_dir_all(dir).map_err(|e| format!("{path} : {e}"))?;
        self.check_inside(dir)?;
        std::fs::write(&full, text).map_err(|e| format!("{path} : {e}"))?;
        // Atlas recharge le fichier s'il est ouvert.
        (self.notify)(
            json!({ "method": "fileWritten", "params": { "extension": self.extension, "path": full } }),
        );
        Ok(())
    }

    fn find_files(&mut self, pattern: String, max: u32) -> Result<Vec<String>, String> {
        self.allow("workspace:read")?;
        let root = self.ctx.root.clone().ok_or("aucun projet ouvert")?;
        // Parcours du disque : compté comme du temps d'API, pas comme du code de l'extension.
        let started = Instant::now();
        let found = find_files(&root, &pattern, max.min(FIND_MAX) as usize);
        self.api_time += started.elapsed();
        Ok(found)
    }
}

impl terminal::Host for State {
    fn run(
        &mut self,
        name: String,
        command_line: String,
        cwd: Option<String>,
    ) -> Result<(), String> {
        let allowed = self.has("terminal");
        let target = clip(&command_line, 500);
        self.access("terminal", &target, allowed, "terminal", |s| {
            let dir = match cwd.as_deref() {
                Some(rel) => s.project_file(rel)?,
                None => s.ctx.root.clone().ok_or("aucun projet ouvert")?,
            };
            s.ask(
                "terminal.run",
                json!({ "name": clip(&name, 60), "commandLine": command_line, "cwd": dir }),
            )
            .map(|_| ())
        })
    }

    fn tasks(&mut self) -> Result<Vec<terminal::TaskInfo>, String> {
        let allowed = self.has("terminal");
        self.access("terminal", "liste des tâches", allowed, "terminal", |s| {
            let list = s.ask("terminal.tasks", json!({}))?;
            Ok(list
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default()
                .iter()
                .take(1000)
                .filter_map(|t| {
                    Some(terminal::TaskInfo {
                        label: t["label"].as_str()?.to_string(),
                        source: t["source"].as_str().unwrap_or_default().to_string(),
                        group: t["group"].as_str().map(str::to_string),
                    })
                })
                .collect())
        })
    }

    fn run_task(&mut self, label: String) -> Result<(), String> {
        let allowed = self.has("terminal");
        let target = format!("tâche {}", clip(&label, 200));
        self.access("terminal", &target, allowed, "terminal", |s| {
            s.ask("terminal.runTask", json!({ "label": label }))
                .map(|_| ())
        })
    }
}

/// Identifiant de vue ou de panneau : lettres, chiffres, `.`, `-`, `_`.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

impl views::Host for State {
    fn refresh(&mut self, view: String) {
        if valid_id(&view) {
            (self.notify)(json!({
                "method": "refreshView",
                "params": { "extension": self.extension, "view": view },
            }));
        }
    }

    fn show_panel(&mut self, id: String, title: String, html: String) -> Result<(), String> {
        if !valid_id(&id) {
            return Err(format!("identifiant de panneau refusé : {id}"));
        }
        if html.len() > PANEL_MAX {
            return Err("page trop grande (2 Mo au plus)".into());
        }
        (self.notify)(json!({
            "method": "showPanel",
            "params": { "extension": self.extension, "id": id, "title": clip(&title, 100), "html": html },
        }));
        Ok(())
    }

    fn post_message(&mut self, id: String, message: String) -> Result<(), String> {
        if !valid_id(&id) {
            return Err(format!("identifiant de panneau refusé : {id}"));
        }
        if message.len() > PANEL_MAX {
            return Err("message trop grand (2 Mo au plus)".into());
        }
        (self.notify)(json!({
            "method": "panelMessage",
            "params": { "extension": self.extension, "id": id, "message": message },
        }));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn motifs_de_fichiers() {
        assert!(glob_match("*.md", "notes.md"));
        assert!(glob_match("*.md", "docs/a/notes.md"));
        assert!(!glob_match("*.md", "notes.mdx"));
        assert!(glob_match("src/**/*.ts", "src/a/b/c.ts"));
        assert!(glob_match("src/**/*.ts", "src/c.ts"));
        assert!(!glob_match("src/**/*.ts", "lib/c.ts"));
        assert!(glob_match("**/*.{ts,js}", "a/b.js"));
        assert!(glob_match("src/?.rs", "src/a.rs"));
        assert!(!glob_match("src/?.rs", "src/ab.rs"));
        assert!(glob_match("Cargo.toml", "crates/x/Cargo.toml"));
        assert!(!glob_match("src/*.rs", "src/a/b.rs"));
    }

    #[test]
    fn fichiers_du_projet() {
        let root = std::env::temp_dir().join(format!("atlas-find-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for f in [
            "a.md",
            "docs/b.md",
            "docs/c.txt",
            "node_modules/x/d.md",
            ".git/e.md",
            "target/f.md",
        ] {
            let p = root.join(f);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "").unwrap();
        }
        assert_eq!(find_files(&root, "*.md", 100), ["a.md", "docs/b.md"]);
        assert_eq!(
            find_files(&root, "docs/*", 100),
            ["docs/b.md", "docs/c.txt"]
        );
        assert_eq!(find_files(&root, "*.md", 1).len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn conversions_json() {
        let r = range_of(&json!({ "start": { "line": 1, "character": 2 }, "end": { "line": 3, "character": 4 } })).unwrap();
        assert_eq!((r.start.line, r.end.character), (1, 4));
        let e = TextEdit {
            range: r,
            new_text: "x".into(),
        };
        assert_eq!(edit_json(&e)["newText"], "x");
        assert_eq!(edit_json(&e)["range"]["end"]["line"], 3);
        assert!(range_of(&json!({ "start": { "line": -1, "character": 0 } })).is_err());
        let d =
            document_of(&json!({ "path": "a.md", "language": "markdown", "text": "t" })).unwrap();
        assert_eq!(d.language, "markdown");
        assert!(document_of(&json!({ "path": "a.md" })).is_err());
        assert!(valid_id("todo.list") && !valid_id("a b") && !valid_id(""));
    }
}
