//! Intégration d'Atlas avec Claude Code.
//!
//! - [`process`] pilote le CLI `claude` installé par l'utilisateur, en `stream-json`.
//!   Atlas ne gère aucun identifiant : il utilise la connexion faite par l'utilisateur
//!   dans Claude Code, ou sa clé API Console.
//! - [`auth`] lit l'état de connexion et passe la méthode choisie dans Atlas
//!   (clé API, jeton, fournisseur cloud ; secrets dans le coffre du système).
//! - [`sessions`] liste les sessions Claude Code d'un workspace pour les reprendre.

pub mod auth;
pub mod mcp;
pub mod process;
pub mod sessions;

pub use auth::{AuthConfig, AuthStatus, Provider, Secret, TestReport};
pub use process::{
    AssistKind, AssistOptions, ClaudeEvent, ClaudeOptions, ClaudeProcess, ImageAttachment,
    PermissionMode,
};
pub use sessions::{
    SessionInfo, TranscriptItem, list_sessions, project_dir_name, read_transcript, transcript_path,
};
