//! Hôte des extensions Atlas avec code.
//!
//! Chaque extension est un composant WebAssembly (API `wit/atlas.wit`) exécuté par Wasmtime avec
//! ses propres limites : mémoire plafonnée, durée d'appel bornée, aucun accès au système (WASI sans
//! fichiers, réseau ni variables d'environnement). Une extension qui dépasse ses limites ou plante est
//! déchargée ; l'hôte et Atlas continuent. L'hôte tourne dans son propre processus (`main.rs`) et
//! dialogue avec Atlas en JSON, une ligne par message.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use anyhow::anyhow;
use serde_json::{Value, json};
use wasmtime::component::{Component, HasSelf, Linker, ResourceTable};
use wasmtime::{Config, Engine, Store, StoreLimits, StoreLimitsBuilder};
use wasmtime_wasi::{WasiCtx, WasiCtxView, WasiView};

wasmtime::component::bindgen!({ world: "extension", path: "wit" });

use atlas::api::window;

/// Mémoire maximale d'une extension.
pub const MEMORY_LIMIT: usize = 64 << 20;
/// Pas de l'horloge qui interrompt les appels trop longs.
const TICK: Duration = Duration::from_millis(10);
/// Durée maximale d'un appel (activation, commande), en pas de `TICK`.
const CALL_TICKS: u64 = 500;

/// Message envoyé à Atlas sans qu'il l'ait demandé (notification d'une extension).
pub type Notify = Arc<dyn Fn(Value) + Send + Sync>;

struct State {
    extension: String,
    notify: Notify,
    limits: StoreLimits,
    wasi: WasiCtx,
    table: ResourceTable,
}

impl WasiView for State {
    fn ctx(&mut self) -> WasiCtxView<'_> {
        WasiCtxView {
            ctx: &mut self.wasi,
            table: &mut self.table,
        }
    }
}

impl window::Host for State {
    fn show_message(&mut self, level: window::Level, message: String) {
        let level = match level {
            window::Level::Info => "info",
            window::Level::Warning => "warning",
            window::Level::Error => "error",
        };
        // Un message démesuré ne doit pas inonder l'interface.
        let message: String = message.chars().take(2000).collect();
        (self.notify)(json!({
            "method": "showMessage",
            "params": { "extension": self.extension, "level": level, "message": message },
        }));
    }
}

struct Loaded {
    store: Store<State>,
    bindings: Extension,
    last_used: std::time::Instant,
}

pub struct Host {
    engine: Engine,
    linker: Linker<State>,
    notify: Notify,
    loaded: HashMap<String, Loaded>,
}

impl Host {
    pub fn new(notify: Notify) -> anyhow::Result<Self> {
        let mut config = Config::new();
        config.epoch_interruption(true);
        let engine = Engine::new(&config)?;
        // Horloge commune : chaque pas rapproche les appels en cours de leur échéance.
        let ticker = engine.weak();
        std::thread::spawn(move || {
            while let Some(engine) = ticker.upgrade() {
                engine.increment_epoch();
                drop(engine);
                std::thread::sleep(TICK);
            }
        });
        let mut linker = Linker::new(&engine);
        wasmtime_wasi::p2::add_to_linker_sync(&mut linker)?;
        Extension::add_to_linker::<State, HasSelf<State>>(&mut linker, |s| s)?;
        Ok(Host {
            engine,
            linker,
            notify,
            loaded: HashMap::new(),
        })
    }

    /// Charge et active l'extension si ce n'est pas déjà fait.
    pub fn load(&mut self, extension: &str, path: &Path) -> anyhow::Result<()> {
        if self.loaded.contains_key(extension) {
            return Ok(());
        }
        let component = Component::from_file(&self.engine, path)
            .map_err(|e| anyhow!("{} illisible : {e}", path.display()))?;
        // WASI sans rien : ni fichiers, ni réseau, ni variables d'environnement ; les erreurs de
        // l'extension (panique Rust) vont dans le journal de l'hôte.
        let wasi = WasiCtx::builder().inherit_stderr().build();
        let state = State {
            extension: extension.to_string(),
            notify: self.notify.clone(),
            limits: StoreLimitsBuilder::new()
                .memory_size(MEMORY_LIMIT)
                .trap_on_grow_failure(true)
                .build(),
            wasi,
            table: ResourceTable::new(),
        };
        let mut store = Store::new(&self.engine, state);
        store.limiter(|s| &mut s.limits);
        store.epoch_deadline_trap();
        store.set_epoch_deadline(CALL_TICKS);
        let bindings = Extension::instantiate(&mut store, &component, &self.linker)
            .map_err(|e| anyhow!("{extension} ne peut pas démarrer : {}", describe(&e)))?;
        bindings
            .call_activate(&mut store)
            .map_err(|e| anyhow!("{extension} : activation interrompue : {}", describe(&e)))?
            .map_err(|e| anyhow!("{extension} : activation refusée : {e}"))?;
        self.loaded.insert(
            extension.to_string(),
            Loaded {
                store,
                bindings,
                last_used: std::time::Instant::now(),
            },
        );
        Ok(())
    }

    /// Exécute une commande de l'extension, chargée au besoin. Une extension qui plante, dépasse sa
    /// mémoire ou sa durée est déchargée : elle sera rechargée au prochain appel.
    pub fn run_command(
        &mut self,
        extension: &str,
        path: &Path,
        command: &str,
        args: &str,
    ) -> anyhow::Result<String> {
        self.load(extension, path)?;
        let loaded = self.loaded.get_mut(extension).expect("chargée juste avant");
        loaded.last_used = std::time::Instant::now();
        loaded.store.set_epoch_deadline(CALL_TICKS);
        match loaded
            .bindings
            .call_run_command(&mut loaded.store, command, args)
        {
            Ok(result) => result.map_err(|e| anyhow!("{command} : {e}")),
            Err(e) => {
                self.loaded.remove(extension);
                Err(anyhow!("{command} interrompue : {}", describe(&e)))
            }
        }
    }

    pub fn unload(&mut self, extension: &str) -> bool {
        self.loaded.remove(extension).is_some()
    }

    /// Décharge les extensions inutilisées depuis `idle` ; renvoie leurs identifiants.
    pub fn unload_idle(&mut self, idle: Duration) -> Vec<String> {
        let gone: Vec<String> = self
            .loaded
            .iter()
            .filter(|(_, l)| l.last_used.elapsed() >= idle)
            .map(|(id, _)| id.clone())
            .collect();
        for id in &gone {
            self.loaded.remove(id);
        }
        gone
    }

    pub fn is_loaded(&self, extension: &str) -> bool {
        self.loaded.contains_key(extension)
    }

    /// Traite une requête `{ id, method, params }` ; renvoie la réponse `{ id, result | error }`.
    pub fn handle(&mut self, request: &Value) -> Value {
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let p = &request["params"];
        let s = |key: &str| p[key].as_str().unwrap_or_default().to_string();
        let result = match request["method"].as_str().unwrap_or_default() {
            "load" => self
                .load(&s("extension"), Path::new(&s("path")))
                .map(|()| Value::Null),
            "runCommand" => {
                let args = if p["args"].is_null() {
                    "null".to_string()
                } else {
                    p["args"].to_string()
                };
                self.run_command(&s("extension"), Path::new(&s("path")), &s("command"), &args)
                    .map(|out| serde_json::from_str(&out).unwrap_or(Value::String(out)))
            }
            "unload" => Ok(Value::Bool(self.unload(&s("extension")))),
            "ping" => Ok(json!({ "version": env!("CARGO_PKG_VERSION"), "api": "0.1.0" })),
            other => Err(anyhow!("méthode inconnue : {other}")),
        };
        match result {
            Ok(result) => json!({ "id": id, "result": result }),
            Err(e) => json!({ "id": id, "error": format!("{e:#}") }),
        }
    }
}

/// Cause lisible d'un arrêt : durée, mémoire, ou erreur de l'extension.
fn describe(e: &wasmtime::Error) -> String {
    match e.downcast_ref::<wasmtime::Trap>() {
        Some(wasmtime::Trap::Interrupt) => format!(
            "durée maximale dépassée ({} s)",
            (CALL_TICKS * TICK.as_millis() as u64) / 1000
        ),
        Some(wasmtime::Trap::AllocationTooLarge) => {
            format!("mémoire maximale dépassée ({} Mo)", MEMORY_LIMIT >> 20)
        }
        _ if format!("{e:#}").contains("growing memory") => {
            format!("mémoire maximale dépassée ({} Mo)", MEMORY_LIMIT >> 20)
        }
        _ => format!("{e:#}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn host() -> (Host, Arc<Mutex<Vec<Value>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        let host = Host::new(Arc::new(move |v| sink.lock().unwrap().push(v))).unwrap();
        (host, seen)
    }

    #[test]
    fn methode_inconnue_et_ping() {
        let (mut host, _) = host();
        let r = host.handle(&json!({ "id": 1, "method": "nope" }));
        assert_eq!(r["error"], "méthode inconnue : nope");
        let r = host.handle(&json!({ "id": 2, "method": "ping" }));
        assert_eq!(r["result"]["api"], "0.1.0");
    }

    #[test]
    fn composant_absent() {
        let (mut host, _) = host();
        let r = host.handle(&json!({ "id": 1, "method": "load", "params": { "extension": "a.b", "path": "introuvable.wasm" } }));
        assert!(r["error"].as_str().unwrap().contains("illisible"));
    }

    /// Extension d'exemple compilée (`examples/extensions/hello`) : chemin donné par
    /// `ATLAS_TEST_EXTENSION`, sinon le test est sauté (la cible wasm32-wasip2 n'est pas partout).
    fn example() -> Option<std::path::PathBuf> {
        std::env::var_os("ATLAS_TEST_EXTENSION").map(Into::into)
    }

    #[test]
    fn extension_exemple_commandes_et_limites() {
        let Some(path) = example() else {
            eprintln!("ATLAS_TEST_EXTENSION absent : test sauté");
            return;
        };
        let (mut host, seen) = host();
        let run =
            |host: &mut Host, command: &str| host.run_command("acme.hello", &path, command, "null");

        assert_eq!(run(&mut host, "hello.greet").unwrap(), "\"ok\"");
        let message = seen.lock().unwrap()[0].clone();
        assert_eq!(message["params"]["extension"], "acme.hello");
        assert_eq!(message["params"]["level"], "info");

        let started = std::time::Instant::now();
        let e = run(&mut host, "hello.loop").unwrap_err().to_string();
        assert!(e.contains("durée maximale"), "{e}");
        assert!(started.elapsed() < Duration::from_secs(15));

        let e = run(&mut host, "hello.memory").unwrap_err().to_string();
        assert!(e.contains("mémoire maximale"), "{e}");

        assert!(!host.is_loaded("acme.hello"), "déchargée après un arrêt");
        // Rechargée après ces arrêts : l'extension marche de nouveau.
        assert_eq!(run(&mut host, "hello.greet").unwrap(), "\"ok\"");
        assert_eq!(seen.lock().unwrap().len(), 2);
        let e = run(&mut host, "hello.unknown").unwrap_err().to_string();
        assert!(e.contains("commande inconnue"), "{e}");

        assert!(host.unload_idle(Duration::from_secs(600)).is_empty());
        assert_eq!(host.unload_idle(Duration::ZERO), ["acme.hello"]);
        assert!(!host.is_loaded("acme.hello"));
    }
}
