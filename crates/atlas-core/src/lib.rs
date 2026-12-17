//! Cœur d'Atlas : système de fichiers, opérations de l'explorateur, recherche et surveillance.

pub mod fs;
pub mod history;
pub mod junit;
pub mod ops;
pub mod replace;
pub mod search;
pub mod stats;
pub mod watch;

pub use fs::{Entry, FsError, list_dir, read_text, write_text};
pub use search::{FileItem, SearchMatch, SearchOptions, SearchResult, list_files, search};
pub use watch::WorkspaceWatcher;
