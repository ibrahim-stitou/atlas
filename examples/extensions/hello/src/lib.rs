//! Extension Atlas d'exemple, en Rust : une commande qui salue, une qui met la sélection en
//! majuscules, une analyse qui signale les marqueurs (`TODO` par défaut, paramètre `hello.marker`),
//! deux commandes qui montrent les limites de l'hôte (durée et mémoire), et toute l'API 0.1.1 :
//! questions, barre d'état, décorations, terminal, fonctions de langage, vue en arbre et panneau.
//! Compilation : `cargo build --release --target wasm32-wasip2`.

// Monde `extension-full` : exporte aussi `language-provider` et `view-provider`.
wit_bindgen::generate!({ world: "extension-full", path: "../../../crates/atlas-ext-host/wit" });

use atlas::api::types::{
    CodeAction, CompletionItem, CompletionKind, Decoration, DecorationStyle, Document, PickItem,
    Position, Range, TextEdit, TreeItem,
};
use atlas::api::window::show_message;
use atlas::api::{editor, net, process, secrets, settings, terminal, views, window, workspace};
use exports::atlas::api::{language_provider, view_provider};
use std::sync::atomic::{AtomicU32, Ordering};

use atlas::api::types::Level;

/// Marqueur signalé : paramètre `hello.marker` (valeur JSON, `"\"FIXME\""`), `TODO` par défaut.
fn marker() -> String {
    settings::get("hello.marker")
        .and_then(|v| v.trim().strip_prefix('"')?.strip_suffix('"').map(String::from))
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| "TODO".into())
}

/// Longueur en unités UTF-16, l'unité des positions de l'API.
fn utf16(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// Occurrences du marqueur : (ligne, colonne, longueur), en UTF-16.
fn markers(text: &str, marker: &str) -> Vec<(u32, u32, u32)> {
    let mut found = Vec::new();
    for (line, content) in text.lines().enumerate() {
        for (byte, _) in content.match_indices(marker) {
            found.push((line as u32, utf16(&content[..byte]), utf16(marker)));
        }
    }
    found
}

/// Chaîne JSON (les réponses des commandes sont du JSON).
fn json(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Chaînes du premier tableau JSON de `args` (`{"files": ["a.md", …]}`), sans dépendance JSON.
fn json_strings(args: &str) -> Vec<String> {
    let Some(start) = args.find('[') else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut chars = args[start + 1..].chars();
    while let Some(c) = chars.next() {
        match c {
            ']' => break,
            '"' => {
                let mut s = String::new();
                while let Some(c) = chars.next() {
                    match c {
                        '"' => break,
                        '\\' => match chars.next() {
                            Some('n') => s.push('\n'),
                            Some('t') => s.push('\t'),
                            Some('u') => {
                                let hex: String = chars.by_ref().take(4).collect();
                                s.extend(u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32));
                            }
                            Some(other) => s.push(other),
                            None => break,
                        },
                        c => s.push(c),
                    }
                }
                out.push(s);
            }
            _ => {}
        }
    }
    out
}

fn range(line: u32, start: u32, end: u32) -> Range {
    Range {
        start: Position { line, character: start },
        end: Position { line, character: end },
    }
}

static PINGS: AtomicU32 = AtomicU32::new(0);

const PANEL: &str = r#"<!doctype html><meta charset="utf-8">
<body style="font: 13px system-ui; padding: 12px">
<h3>Panneau de l'extension Bonjour</h3>
<button id="b">Envoyer « ping » à l'extension</button>
<p id="r">Pas encore de réponse.</p>
<script>
  document.getElementById("b").onclick = () => atlas.postMessage("ping");
  window.addEventListener("message", (e) => { document.getElementById("r").textContent = e.data; });
</script>"#;

struct Hello;

impl Guest for Hello {
    fn activate() -> Result<(), String> {
        Ok(())
    }

    fn run_command(command: String, args: String) -> Result<String, String> {
        match command.as_str() {
            "hello.greet" => {
                show_message(Level::Info, "Bonjour depuis une extension WebAssembly !");
                Ok("\"ok\"".into())
            }
            // Droits `workspace:read` et `workspace:write`.
            "hello.upper" => {
                let text = editor::selection()?.ok_or("aucune sélection")?;
                editor::replace_selection(&text.to_uppercase())?;
                Ok(format!("{}", text.chars().count()))
            }
            // Droit `process:git` : programme lancé sans shell, à la racine du projet.
            "hello.git" => {
                let out = process::run("git", &["--version".to_string()], None)?;
                show_message(Level::Info, out.stdout.trim());
                Ok(format!("{}", out.code.unwrap_or(-1)))
            }
            // Droit `net:api.github.com` : HTTPS seulement, vers les domaines accordés.
            "hello.zen" => {
                let r = net::fetch(&net::Request {
                    method: "GET".into(),
                    url: "https://api.github.com/zen".into(),
                    headers: vec![("user-agent".into(), "atlas-extension-hello".into())],
                    body: None,
                })?;
                let text = String::from_utf8_lossy(&r.body).to_string();
                show_message(Level::Info, &format!("{} : {text}", r.status));
                Ok(format!("{}", r.status))
            }
            // Droit `secrets` : coffre du système. Compte les appels d'une session à l'autre.
            "hello.secret" => {
                let n = secrets::get("count")?.and_then(|v| v.parse::<u32>().ok()).unwrap_or(0) + 1;
                secrets::set("count", &n.to_string())?;
                show_message(Level::Info, &format!("Secret relu et réécrit : {n}"));
                Ok(format!("{n}"))
            }
            // Questions à l'utilisateur : liste de choix, puis saisie, puis confirmation.
            "hello.ask" => {
                let items = ["TODO", "FIXME", "NOTE"].map(|m| PickItem {
                    id: m.into(),
                    label: m.into(),
                    detail: Some(format!("Signaler « {m} »")),
                });
                let Some(choice) = window::quick_pick("Marqueur à signaler", &items) else {
                    return Ok("null".into());
                };
                let Some(name) = window::input_box("Votre prénom", "") else {
                    return Ok("null".into());
                };
                let answer = window::ask(
                    Level::Info,
                    &format!("{name}, signaler « {choice} » ?"),
                    &["Oui".to_string(), "Non".to_string()],
                );
                window::set_status(Some(&format!("Bonjour : {choice}")), Some("Marqueur choisi"));
                Ok(format!("\"{}\"", answer.unwrap_or_default()))
            }
            // Décorations : surligne les marqueurs du document actif.
            "hello.decorate" => {
                let doc = editor::active_document()?.ok_or("aucun fichier ouvert")?;
                let marker = marker();
                let found = markers(&doc.text, &marker);
                let decorations: Vec<Decoration> = found
                    .iter()
                    .map(|&(line, column, len)| Decoration {
                        range: range(line, column, column + len),
                        style: DecorationStyle::Highlight,
                        hover: Some(format!("Marqueur {marker}")),
                        after: Some(" ← à faire".into()),
                    })
                    .collect();
                editor::set_decorations(&doc.path, "markers", &decorations)?;
                Ok(format!("{}", found.len()))
            }
            // Fichiers du projet : compte les fichiers Markdown.
            "hello.find" => {
                let files = workspace::find_files("*.md", 1000)?;
                let n = files.len();
                let s = if n > 1 { "s" } else { "" };
                show_message(Level::Info, &format!("{n} fichier{s} Markdown"));
                Ok(format!("{}", files.len()))
            }
            // Droit `terminal` : commande lancée dans un terminal d'Atlas, visible de l'utilisateur.
            "hello.terminal" => {
                terminal::run("Bonjour", "git status", None)?;
                Ok("\"ok\"".into())
            }
            // Tâches du projet : choisie dans la palette, lancée dans un terminal.
            "hello.task" => {
                let items: Vec<PickItem> = terminal::tasks()?
                    .into_iter()
                    .map(|t| PickItem {
                        id: t.label.clone(),
                        label: t.label,
                        detail: Some(t.source),
                    })
                    .collect();
                if items.is_empty() {
                    return Ok("null".into());
                }
                let Some(label) = window::quick_pick("Tâche à lancer", &items) else {
                    return Ok("null".into());
                };
                terminal::run_task(&label)?;
                Ok(format!("{label:?}"))
            }
            // Panneau : page HTML isolée qui échange des messages avec l'extension.
            "hello.panel" => {
                views::show_panel("hello.panel", "Bonjour", PANEL)?;
                Ok("\"ok\"".into())
            }
            // Ouvert depuis la vue « Marqueurs » : l'argument est l'identifiant de l'élément.
            "hello.openMarker" => {
                let id = args.trim().trim_matches('"');
                let (path, line) = id.rsplit_once('#').ok_or("élément inconnu")?;
                editor::open_file(path, line.parse().ok())?;
                Ok("\"ok\"".into())
            }
            // Fournisseur de contexte `@marqueurs` du panneau Claude : l'argument est le texte tapé
            // après `@marqueurs:` (chaîne JSON), ici un filtre sur le chemin des fichiers.
            "hello.markersContext" => {
                let filter = args.trim().trim_matches('"').to_lowercase();
                let marker = marker();
                let mut lines = Vec::new();
                for path in workspace::find_files("*.md", 200)? {
                    if !path.to_lowercase().contains(&filter) {
                        continue;
                    }
                    let text = workspace::read_file(&path).unwrap_or_default();
                    let all: Vec<&str> = text.lines().collect();
                    for (line, _, _) in markers(&text, &marker) {
                        lines.push(format!("{path}:{} {}", line + 1, all[line as usize].trim()));
                    }
                }
                lines.dedup(); // plusieurs marqueurs sur une ligne
                if lines.is_empty() {
                    return Ok("null".into());
                }
                let title = format!("Lignes qui portent « {marker} » ({})", lines.len());
                Ok(format!("{{\"title\":{},\"body\":{}}}", json(&title), json(&lines.join("\n"))))
            }
            // Vérification du lot de modifications de Claude (`contributes.agentChecks`) : reçoit
            // `{"files": [...]}`, renvoie un constat par ligne qui porte le marqueur.
            "hello.checkMarkers" => {
                let marker = marker();
                let mut findings = Vec::new();
                for path in json_strings(&args) {
                    let Ok(text) = workspace::read_file(&path) else {
                        continue; // fichier supprimé
                    };
                    let mut last = None;
                    for (line, _, _) in markers(&text, &marker) {
                        if last.replace(line) == Some(line) {
                            continue;
                        }
                        let message = format!("« {marker} » laissé dans le code");
                        findings.push(format!(
                            "{{\"path\":{},\"line\":{line},\"severity\":\"warning\",\"message\":{}}}",
                            json(&path),
                            json(&message)
                        ));
                    }
                }
                Ok(format!("[{}]", findings.join(",")))
            }
            // Boucle sans fin : l'hôte l'interrompt après 5 s, Atlas reste fluide.
            "hello.loop" => {
                let mut n: u64 = 0;
                loop {
                    n = std::hint::black_box(n.wrapping_add(1));
                }
            }
            // Mémoire sans fin : l'hôte refuse au-delà de 64 Mo.
            "hello.memory" => {
                let mut keep: Vec<Vec<u8>> = Vec::new();
                loop {
                    keep.push(vec![1; 1 << 20]);
                    std::hint::black_box(&keep);
                }
            }
            other => Err(format!("commande inconnue : {other}")),
        }
    }

    fn diagnose(_path: String, text: String) -> Vec<Diagnostic> {
        let marker = marker();
        markers(&text, &marker)
            .into_iter()
            .map(|(line, column, len)| Diagnostic {
                line,
                column,
                end_line: line,
                end_column: column + len,
                severity: Level::Info,
                message: format!("{marker} : reste à faire"),
            })
            .collect()
    }
}

impl language_provider::Guest for Hello {
    /// Propose les marqueurs ; Atlas filtre selon ce qui est déjà tapé.
    fn complete(_doc: Document, _at: Position) -> Vec<CompletionItem> {
        ["TODO", "FIXME", "NOTE"]
            .map(|m| CompletionItem {
                label: m.into(),
                kind: CompletionKind::Keyword,
                detail: Some("Marqueur".into()),
                insert_text: Some(format!("{m}: ")),
            })
            .into()
    }

    fn hover(doc: Document, at: Position) -> Option<String> {
        let marker = marker();
        markers(&doc.text, &marker)
            .into_iter()
            .find(|&(line, column, len)| {
                line == at.line && (column..=column + len).contains(&at.character)
            })
            .map(|_| format!("**{marker}** : reste à faire (extension Bonjour)"))
    }

    /// Sur une ligne qui porte le marqueur : le retirer.
    fn code_actions(doc: Document, r: Range) -> Vec<CodeAction> {
        let marker = marker();
        markers(&doc.text, &marker)
            .into_iter()
            .filter(|&(line, _, _)| (r.start.line..=r.end.line).contains(&line))
            .map(|(line, column, len)| CodeAction {
                title: format!("Retirer « {marker} »"),
                edits: vec![TextEdit {
                    range: range(line, column, column + len),
                    new_text: String::new(),
                }],
                command: None,
            })
            .collect()
    }

    /// Mise en forme : retire les espaces en fin de ligne.
    fn format(doc: Document) -> Vec<TextEdit> {
        doc.text
            .lines()
            .enumerate()
            .filter_map(|(line, content)| {
                let kept = content.trim_end();
                (kept.len() < content.len()).then(|| TextEdit {
                    range: range(line as u32, utf16(kept), utf16(content)),
                    new_text: String::new(),
                })
            })
            .collect()
    }
}

impl view_provider::Guest for Hello {
    /// Vue « Marqueurs » : les fichiers Markdown qui portent le marqueur, puis leurs lignes.
    fn children(view: String, parent: Option<String>) -> Vec<TreeItem> {
        if view != "hello.markers" {
            return Vec::new();
        }
        let marker = marker();
        let read = |path: &str| workspace::read_file(path).unwrap_or_default();
        match parent {
            None => workspace::find_files("*.md", 200)
                .unwrap_or_default()
                .into_iter()
                .filter_map(|path| {
                    let n = markers(&read(&path), &marker).len();
                    (n > 0).then(|| TreeItem {
                        id: path.clone(),
                        label: path,
                        description: Some(format!("{n}")),
                        tooltip: None,
                        expandable: true,
                        command: None,
                    })
                })
                .collect(),
            Some(path) => {
                let text = read(&path);
                let lines: Vec<&str> = text.lines().collect();
                markers(&text, &marker)
                    .into_iter()
                    .map(|(line, _, _)| TreeItem {
                        id: format!("{path}#{line}"),
                        label: format!("ligne {}", line + 1),
                        description: Some(lines[line as usize].trim().chars().take(80).collect()),
                        tooltip: None,
                        expandable: false,
                        command: Some("hello.openMarker".into()),
                    })
                    .collect()
            }
        }
    }

    fn panel_message(panel: String, message: String) {
        if message == "ping" {
            let n = PINGS.fetch_add(1, Ordering::Relaxed) + 1;
            let _ = views::post_message(&panel, &format!("pong n° {n}"));
        }
    }
}

export!(Hello);
