//! Cœur de Lumen : accès au système de fichiers du workspace.

pub mod fs;

pub use fs::{list_dir, read_text, write_text, Entry, FsError};
