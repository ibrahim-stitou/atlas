use std::sync::Mutex;

use serde::Serialize;
use sysinfo::{Pid, Process, ProcessRefreshKind, ProcessesToUpdate, System};
use tauri::State;

/// Garde la table des processus entre deux mesures pour éviter de tout réallouer.
#[derive(Default)]
pub struct Probe(Mutex<Option<System>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryUsage {
    /// Processus Lumen (cœur Rust).
    pub core: u64,
    /// Cœur + tous ses descendants (WebView2, terminaux, Claude, serveurs de langage…).
    pub total: u64,
    pub processes: usize,
}

/// Mémoire propre à un processus, additionnable sans compter deux fois les pages partagées :
/// octets privés sous Windows (ce qu'affiche le Gestionnaire des tâches), RSS ailleurs.
fn own_memory(p: &Process) -> u64 {
    if cfg!(windows) {
        // sysinfo range `PrivateUsage` dans `virtual_memory` sous Windows.
        p.virtual_memory()
    } else {
        p.memory()
    }
}

/// Mémoire de Lumen et de tout son arbre de processus (WebView2 compris).
#[tauri::command]
pub fn memory_usage(probe: State<'_, Probe>) -> Option<MemoryUsage> {
    let me = Pid::from_u32(std::process::id());
    let mut guard = probe.0.lock().unwrap();
    if guard.is_none() {
        *guard = Some(System::new().ok()?);
    }
    let sys = guard.as_mut()?;
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_memory(),
    );

    let core = own_memory(sys.process(me)?);
    let mut tree = vec![me];
    let mut total = core;
    let mut i = 0;
    while i < tree.len() {
        let parent = tree[i];
        for (pid, p) in sys.processes() {
            if p.parent() == Some(parent) && !tree.contains(pid) {
                tree.push(*pid);
                total += own_memory(p);
            }
        }
        i += 1;
    }
    Some(MemoryUsage {
        core,
        total,
        processes: tree.len(),
    })
}
