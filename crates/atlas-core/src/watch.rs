//! Surveillance du workspace : les changements disque sont regroupés (debounce)
//! puis transmis en un seul lot, hors dossiers ignorés courants.

use std::path::{Path, PathBuf};
use std::time::Duration;

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, DebouncedEventBatch, Debouncer, new_debouncer};

/// Dossiers dont l'agitation ne doit jamais réveiller l'interface.
const NOISY: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".next",
    "dist",
    "build",
    "vendor",
    "__pycache__",
];

pub struct WorkspaceWatcher {
    _debouncer: Debouncer<RecommendedWatcher>,
}

fn is_noisy(root: &Path, path: &Path) -> bool {
    // Si le chemin n'est pas sous la racine telle qu'écrite (liens symboliques, ex. /var
    // → /private/var sous macOS), on examine le chemin complet plutôt que de l'ignorer.
    let rel = path.strip_prefix(root).unwrap_or(path);
    // Fichier temporaire de l'écriture atomique (voir fs::write_text) : seul le renommage compte.
    let temp = path.extension().is_some_and(|e| e == "atlas-tmp");
    temp || rel
        .components()
        .any(|c| NOISY.iter().any(|n| c.as_os_str() == *n))
}

impl WorkspaceWatcher {
    /// `on_change` reçoit les chemins modifiés, créés ou supprimés (sans doublons).
    /// S'il reçoit la racine elle-même, tout l'état du workspace doit être relu.
    pub fn new(
        root: &Path,
        on_change: impl Fn(Vec<PathBuf>) + Send + 'static,
    ) -> Result<Self, notify_debouncer_mini::notify::Error> {
        let root_owned = root.to_path_buf();
        let mut debouncer = new_debouncer(
            Duration::from_millis(250),
            move |res: DebounceEventResult| {
                let events = match res {
                    Ok(DebouncedEventBatch::Events(events)) => events,
                    // Des événements ont été perdus : on signale la racine, l'UI rafraîchit tout.
                    Ok(_) => return on_change(vec![root_owned.clone()]),
                    Err(_) => return,
                };
                let mut paths: Vec<PathBuf> = events
                    .into_iter()
                    .map(|e| e.path)
                    .filter(|p| !is_noisy(&root_owned, p))
                    .collect();
                paths.sort();
                paths.dedup();
                if !paths.is_empty() {
                    on_change(paths);
                }
            },
        )?;
        debouncer.watcher().watch(root, RecursiveMode::Recursive)?;
        Ok(Self {
            _debouncer: debouncer,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_noisy_directories() {
        let root = Path::new("/w");
        assert!(is_noisy(root, Path::new("/w/node_modules/a.js")));
        assert!(is_noisy(root, Path::new("/w/.git/index")));
        assert!(!is_noisy(root, Path::new("/private/w/src/a.rs")));
        assert!(!is_noisy(root, Path::new("/w/src/main.rs")));
        assert!(!is_noisy(root, Path::new("/w/targets.md")));
        assert!(is_noisy(root, Path::new("/w/src/.a.rs.atlas-tmp")));
    }

    #[test]
    fn reports_file_changes() {
        let t = tempfile::tempdir().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _w = WorkspaceWatcher::new(t.path(), move |p| {
            let _ = tx.send(p);
        })
        .unwrap();
        std::thread::sleep(Duration::from_millis(100));
        std::fs::write(t.path().join("a.txt"), "x").unwrap();
        // macOS (FSEvents) peut d'abord signaler le dossier lui-même : on attend le fichier.
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let mut seen = Vec::new();
        while !seen
            .iter()
            .any(|p: &std::path::PathBuf| p.ends_with("a.txt"))
        {
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            match rx.recv_timeout(left) {
                Ok(paths) => seen.extend(paths),
                Err(_) => panic!("a.txt non signalé : {seen:?}"),
            }
        }
    }
}
