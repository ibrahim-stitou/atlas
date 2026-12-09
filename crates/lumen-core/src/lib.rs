//! Cœur de Lumen : système de fichiers, recherche et surveillance du workspace.

pub mod fs;
pub mod search;
pub mod watch;

pub use fs::{Entry, FsError, list_dir, read_text, write_text};
pub use search::{FileItem, SearchMatch, SearchOptions, SearchResult, list_files, search};
pub use watch::WorkspaceWatcher;
