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

/// Socket en écoute : adresse, port, processus.
type Socket = (String, u16, u32);

/// Outil du système qui liste les sockets en écoute, et le lecteur de sa sortie.
type Lister = (
    &'static str,
    &'static [&'static str],
    fn(&str) -> Vec<Socket>,
);

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ListeningPort {
    pub port: u16,
    /// Adresse d'écoute (`127.0.0.1`, `0.0.0.0`, `::`…).
    pub address: String,
    pub pid: u32,
    pub process: String,
}

/// Sépare `adresse:port` (IPv6 entre crochets ou non).
fn split_endpoint(s: &str) -> Option<(String, u16)> {
    let (addr, port) = s.rsplit_once(':')?;
    let addr = addr.trim_start_matches('[').trim_end_matches(']');
    Some((
        if addr == "*" { "0.0.0.0" } else { addr }.to_string(),
        port.parse().ok()?,
    ))
}

/// `netstat -ano` (Windows). L'état est traduit selon la langue du système
/// (« LISTENING », « ABHÖREN »…) : on reconnaît l'écoute à l'adresse distante nulle.
fn parse_netstat(out: &str) -> Vec<Socket> {
    out.lines()
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() != 5 || !cols[0].eq_ignore_ascii_case("TCP") {
                return None;
            }
            if !matches!(cols[2], "0.0.0.0:0" | "[::]:0") {
                return None;
            }
            let (addr, port) = split_endpoint(cols[1])?;
            Some((addr, port, cols[4].parse().ok()?))
        })
        .collect()
}

/// `ss -ltnpH` (Linux) : `LISTEN 0 4096 127.0.0.1:5432 0.0.0.0:* users:(("node",pid=12,fd=3))`.
fn parse_ss(out: &str) -> Vec<Socket> {
    out.lines()
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            let local = cols.get(3)?;
            let pid = line
                .split("pid=")
                .nth(1)?
                .split([',', ')'])
                .next()?
                .parse()
                .ok()?;
            let (addr, port) = split_endpoint(local.split('%').next()?)?;
            Some((addr, port, pid))
        })
        .collect()
}

/// `lsof -nP -iTCP -sTCP:LISTEN -Fpn` (macOS) : lignes `p<pid>` puis `n<adresse:port>`.
fn parse_lsof(out: &str) -> Vec<Socket> {
    let mut pid = 0;
    let mut found = Vec::new();
    for line in out.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().unwrap_or(0);
        } else if let Some(n) = line.strip_prefix('n')
            && let Some((addr, port)) = split_endpoint(n)
        {
            found.push((addr, port, pid));
        }
    }
    found
}

fn listening_sockets() -> Vec<Socket> {
    let (program, args, parse): Lister = if cfg!(windows) {
        ("netstat", &["-ano", "-p", "TCP"], parse_netstat)
    } else if cfg!(target_os = "macos") {
        (
            "lsof",
            &["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"],
            parse_lsof,
        )
    } else {
        ("ss", &["-ltnpH"], parse_ss)
    };
    let mut cmd = std::process::Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut found = cmd
        .output()
        .map(|o| parse(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default();
    if cfg!(windows) {
        // `-p TCP` ne liste que l'IPv4 : on ajoute l'IPv6.
        let mut v6 = std::process::Command::new("netstat");
        v6.args(["-ano", "-p", "TCPv6"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            v6.creation_flags(0x0800_0000);
        }
        if let Ok(o) = v6.output() {
            found.extend(parse_netstat(&String::from_utf8_lossy(&o.stdout)));
        }
    }
    found
}

/// Ports TCP en écoute ouverts par les processus lancés depuis Lumen (terminaux, tâches…),
/// un par couple port/processus, triés par port.
#[tauri::command]
pub async fn listening_ports() -> Vec<ListeningPort> {
    tauri::async_runtime::spawn_blocking(|| {
        let me = Pid::from_u32(std::process::id());
        let Ok(mut sys) = System::new() else {
            return Vec::new();
        };
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing(),
        );
        let mut tree = vec![me];
        let mut i = 0;
        while i < tree.len() {
            let parent = tree[i];
            for (pid, p) in sys.processes() {
                if p.parent() == Some(parent) && !tree.contains(pid) {
                    tree.push(*pid);
                }
            }
            i += 1;
        }
        let mut ports: Vec<ListeningPort> = Vec::new();
        for (address, port, pid) in listening_sockets() {
            let id = Pid::from_u32(pid);
            if id == me || !tree.contains(&id) {
                continue;
            }
            let process = sys
                .process(id)
                .map(|p| p.name().to_string_lossy().into_owned())
                .unwrap_or_default();
            // WebView2 (port de débogage en développement) : pas un serveur du projet.
            if process.to_lowercase().starts_with("msedgewebview2") {
                continue;
            }
            if ports.iter().any(|p| p.port == port && p.pid == pid) {
                continue;
            }
            ports.push(ListeningPort {
                port,
                address,
                pid,
                process,
            });
        }
        ports.sort_by_key(|p| (p.port, p.pid));
        ports
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn netstat_reconnait_l_ecoute_sans_dependre_de_la_langue() {
        let out = "\r\nConnexions actives\r\n\r\n  Proto  Adresse locale         Adresse distante       État\r\n  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1180\r\n  TCP    127.0.0.1:5173         0.0.0.0:0              ABHÖREN         4242\r\n  TCP    127.0.0.1:50000        127.0.0.1:50001        ESTABLISHED     4242\r\n  TCP    [::1]:3000             [::]:0                 LISTENING       77\r\n  UDP    0.0.0.0:500            *:*                                    9\r\n";
        assert_eq!(
            parse_netstat(out),
            vec![
                ("0.0.0.0".into(), 135, 1180),
                ("127.0.0.1".into(), 5173, 4242),
                ("::1".into(), 3000, 77)
            ]
        );
    }

    #[test]
    fn ss_et_lsof() {
        let ss = "LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:((\"node\",pid=321,fd=24))\nLISTEN 0 4096 [::]:8080 [::]:* users:((\"java\",pid=9,fd=3),(\"java\",pid=10,fd=3))\nLISTEN 0 128 0.0.0.0:22 0.0.0.0:*\n";
        assert_eq!(
            parse_ss(ss),
            vec![("127.0.0.1".into(), 5173, 321), ("::".into(), 8080, 9)]
        );
        let lsof = "p321\nf24\nn127.0.0.1:5173\np9\nf3\nn*:8080\n";
        assert_eq!(
            parse_lsof(lsof),
            vec![("127.0.0.1".into(), 5173, 321), ("0.0.0.0".into(), 8080, 9)]
        );
    }
}

/// Heure de lancement du processus (ms depuis l'époque Unix), pour mesurer le démarrage.
static STARTED_AT: std::sync::OnceLock<u64> = std::sync::OnceLock::new();

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// À appeler au tout début de `run`.
pub fn mark_start() {
    STARTED_AT.get_or_init(now_ms);
}

#[tauri::command]
pub fn process_started() -> u64 {
    *STARTED_AT.get_or_init(now_ms)
}
