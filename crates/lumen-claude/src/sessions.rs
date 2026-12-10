use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub title: Option<String>,
    pub last_prompt: Option<String>,
    /// Dernière modification du transcript, en millisecondes depuis l'epoch.
    pub updated_at: u64,
}

/// Nom du dossier de transcripts que Claude Code utilise pour un workspace :
/// chaque caractère non alphanumérique ASCII devient `-`.
/// `C:\Users\me\app` → `C--Users-me-app`.
pub fn project_dir_name(workspace: &Path) -> String {
    workspace
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

fn projects_root() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR") {
        return Some(PathBuf::from(dir).join("projects"));
    }
    dirs::home_dir().map(|h| h.join(".claude").join("projects"))
}

/// Liste les sessions Claude Code du workspace, de la plus récente à la plus ancienne.
pub fn list_sessions(workspace: &Path) -> Vec<SessionInfo> {
    let Some(root) = projects_root() else {
        return Vec::new();
    };
    list_sessions_in(&root.join(project_dir_name(workspace)))
}

pub fn list_sessions_in(dir: &Path) -> Vec<SessionInfo> {
    let Ok(read) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut sessions: Vec<SessionInfo> = read
        .filter_map(Result::ok)
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| read_session(&e.path()))
        .collect();
    sessions.sort_by_key(|s| std::cmp::Reverse(s.updated_at));
    sessions
}

/// Le format des transcripts n'est pas une API publique : on ne lit que quelques
/// enregistrements (`ai-title`, `last-prompt`), on ignore tout le reste,
/// y compris les métadonnées de compte.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum Record {
    AiTitle {
        #[serde(rename = "aiTitle")]
        ai_title: String,
    },
    LastPrompt {
        #[serde(rename = "lastPrompt")]
        last_prompt: String,
    },
}

fn read_session(path: &Path) -> Option<SessionInfo> {
    let id = path.file_stem()?.to_string_lossy().into_owned();
    let updated_at = path
        .metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);

    let mut info = SessionInfo {
        id,
        title: None,
        last_prompt: None,
        updated_at,
    };
    let reader = BufReader::new(File::open(path).ok()?);
    for line in reader.lines().map_while(Result::ok) {
        // Filtre rapide avant tout parsing JSON : les transcripts font souvent plusieurs Mo.
        if !(line.contains("\"ai-title\"") || line.contains("\"last-prompt\"")) {
            continue;
        }
        match serde_json::from_str::<Record>(&line) {
            Ok(Record::AiTitle { ai_title }) => info.title = Some(ai_title),
            Ok(Record::LastPrompt { last_prompt }) => info.last_prompt = Some(last_prompt),
            Err(_) => {}
        }
    }
    Some(info)
}

/// Élément d'une conversation passée, pour la réafficher à la reprise.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TranscriptItem {
    User { text: String },
    Assistant { text: String },
    Tool { name: String, detail: String },
}

/// Nombre maximal d'éléments renvoyés (les plus récents).
const TRANSCRIPT_LIMIT: usize = 400;

/// Messages d'une session du workspace. Lecture tolérante : les lignes inconnues,
/// les branches annexes (sous-agents) et les messages techniques sont ignorés.
pub fn read_transcript(workspace: &Path, id: &str) -> Vec<TranscriptItem> {
    transcript_path(workspace, id)
        .map(|path| read_transcript_file(&path))
        .unwrap_or_default()
}

/// Fichier de transcription d'une session (s'il existe).
pub fn transcript_path(workspace: &Path, id: &str) -> Option<PathBuf> {
    let valid = !id.is_empty()
        && id.len() <= 128
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let path = projects_root()
        .filter(|_| valid)?
        .join(project_dir_name(workspace))
        .join(format!("{id}.jsonl"));
    path.is_file().then_some(path)
}

pub fn read_transcript_file(path: &Path) -> Vec<TranscriptItem> {
    let Ok(file) = File::open(path) else {
        return Vec::new();
    };
    let mut items: Vec<TranscriptItem> = Vec::new();
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        if !(line.contains("\"type\":\"user\"") || line.contains("\"type\":\"assistant\"")) {
            continue;
        }
        let Ok(record) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        if record["isSidechain"] == true || record["isMeta"] == true {
            continue;
        }
        let role = record["type"].as_str().unwrap_or_default();
        let content = &record["message"]["content"];
        let blocks: Vec<&serde_json::Value> = match content {
            serde_json::Value::String(_) => vec![content],
            serde_json::Value::Array(list) => list.iter().collect(),
            _ => continue,
        };
        for block in blocks {
            let text = block.as_str().or_else(|| {
                (block["type"] == "text")
                    .then(|| block["text"].as_str())
                    .flatten()
            });
            match (role, text) {
                ("user", Some(t)) if !t.trim().is_empty() && !t.starts_with('<') => {
                    items.push(TranscriptItem::User {
                        text: t.to_string(),
                    });
                }
                ("assistant", Some(t)) if !t.trim().is_empty() => {
                    if let Some(TranscriptItem::Assistant { text }) = items.last_mut() {
                        text.push_str("\n\n");
                        text.push_str(t);
                    } else {
                        items.push(TranscriptItem::Assistant {
                            text: t.to_string(),
                        });
                    }
                }
                ("assistant", None) if block["type"] == "tool_use" => {
                    let input = &block["input"];
                    let detail = [
                        "file_path",
                        "path",
                        "command",
                        "pattern",
                        "url",
                        "description",
                    ]
                    .iter()
                    .find_map(|k| input[k].as_str())
                    .unwrap_or_default();
                    items.push(TranscriptItem::Tool {
                        name: block["name"].as_str().unwrap_or("outil").to_string(),
                        detail: detail.chars().take(120).collect(),
                    });
                }
                _ => {}
            }
        }
    }
    let skip = items.len().saturating_sub(TRANSCRIPT_LIMIT);
    items.drain(..skip);
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_main_conversation_only() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("s.jsonl");
        std::fs::write(
            &path,
            concat!(
                r#"{"type":"session-owner","accountUuid":"x"}"#,
                "\n",
                r#"{"type":"user","message":{"role":"user","content":"salut"}}"#,
                "\n",
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Bonjour"}]}}"#,
                "\n",
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Je regarde."},{"type":"tool_use","name":"Read","input":{"file_path":"src/a.ts"}}]}}"#,
                "\n",
                r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"..."}]}}"#,
                "\n",
                r#"{"type":"user","isSidechain":true,"message":{"content":"sous-agent"}}"#,
                "\n",
                r#"{"type":"user","isMeta":true,"message":{"content":"technique"}}"#,
                "\n",
                r#"{"type":"user","message":{"content":"<command-name>/clear</command-name>"}}"#,
                "\n",
                "pas du json\n",
            ),
        )
        .unwrap();
        assert_eq!(
            read_transcript_file(&path),
            vec![
                TranscriptItem::User {
                    text: "salut".into()
                },
                TranscriptItem::Assistant {
                    text: "Bonjour\n\nJe regarde.".into()
                },
                TranscriptItem::Tool {
                    name: "Read".into(),
                    detail: "src/a.ts".into()
                },
            ]
        );
        assert!(read_transcript(Path::new("x"), "../secret").is_empty());
    }

    #[test]
    fn encodes_project_dir_like_claude_code() {
        assert_eq!(
            project_dir_name(Path::new(r"C:\Users\lenovo")),
            "C--Users-lenovo"
        );
        assert_eq!(
            project_dir_name(Path::new("/home/me/my_app")),
            "-home-me-my-app"
        );
    }

    #[test]
    fn reads_title_and_last_prompt_ignoring_unknown_lines() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(
            t.path().join("abc.jsonl"),
            concat!(
                r#"{"type":"mode","mode":"normal"}"#,
                "\n",
                r#"{"type":"user","message":{"role":"user","content":"salut"}}"#,
                "\n",
                "pas du json\n",
                r#"{"type":"ai-title","aiTitle":"Premier titre","sessionId":"abc"}"#,
                "\n",
                r#"{"type":"ai-title","aiTitle":"Titre final","sessionId":"abc"}"#,
                "\n",
                r#"{"type":"last-prompt","lastPrompt":"corrige le bug","sessionId":"abc"}"#,
                "\n",
            ),
        )
        .unwrap();
        std::fs::write(t.path().join("notes.txt"), "ignoré").unwrap();

        let sessions = list_sessions_in(t.path());
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "abc");
        assert_eq!(sessions[0].title.as_deref(), Some("Titre final"));
        assert_eq!(sessions[0].last_prompt.as_deref(), Some("corrige le bug"));
    }
}
