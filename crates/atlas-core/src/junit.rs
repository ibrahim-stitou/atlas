//! Rapports JUnit écrits par Maven (Surefire, Failsafe) et Gradle dans chaque module du projet.

use std::fs;
use std::path::Path;
use std::time::SystemTime;

/// Dossiers jamais parcourus : dépendances, historique git, sources.
const SKIP: &[&str] = &[
    ".git",
    "node_modules",
    "src",
    ".idea",
    ".atlas",
    ".gradle",
    ".mvn",
];
const MAX_DEPTH: usize = 6;

/// Contenu des rapports `TEST-*.xml` modifiés depuis `since`, dans `target/surefire-reports`,
/// `target/failsafe-reports` et `build/test-results/<tâche>` de la racine et des sous-modules.
pub fn recent_reports(root: &Path, since: SystemTime) -> Vec<String> {
    let mut out = Vec::new();
    walk(root, since, 0, &mut out);
    out
}

fn walk(dir: &Path, since: SystemTime, depth: usize, out: &mut Vec<String>) {
    if depth > MAX_DEPTH {
        return;
    }
    for sub in ["target/surefire-reports", "target/failsafe-reports"] {
        read_reports(&dir.join(sub), since, out);
    }
    if let Ok(tasks) = fs::read_dir(dir.join("build/test-results")) {
        for task in tasks.flatten() {
            read_reports(&task.path(), since, out);
        }
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let name = e.file_name();
        let name = name.to_string_lossy();
        let is_dir = e.file_type().is_ok_and(|t| t.is_dir());
        if !is_dir
            || SKIP.contains(&name.as_ref())
            || name == "target"
            || name == "build"
            || name.starts_with('.')
        {
            continue;
        }
        walk(&e.path(), since, depth + 1, out);
    }
}

fn read_reports(dir: &Path, since: SystemTime, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let name = e.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with("TEST-") && name.ends_with(".xml")) {
            continue;
        }
        let fresh = e
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t >= since);
        if fresh && let Ok(text) = fs::read_to_string(e.path()) {
            out.push(text);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn finds_fresh_reports_in_modules_only() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let write = |rel: &str, text: &str| {
            let p = root.join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, text).unwrap();
        };
        write("target/surefire-reports/TEST-a.xml", "root");
        write("core/target/surefire-reports/TEST-b.xml", "module");
        write("api/build/test-results/test/TEST-c.xml", "gradle");
        write("core/target/surefire-reports/b.txt", "ignored");
        write(
            "node_modules/x/target/surefire-reports/TEST-d.xml",
            "ignored",
        );
        let mut found = recent_reports(root, SystemTime::now() - Duration::from_secs(60));
        found.sort();
        assert_eq!(found, ["gradle", "module", "root"]);
        assert!(recent_reports(root, SystemTime::now() + Duration::from_secs(60)).is_empty());
    }
}
