//! Hôte des extensions Atlas avec code.
//!
//! Chaque extension est un composant WebAssembly (API `wit/atlas.wit`) exécuté par Wasmtime avec
//! ses propres limites : mémoire plafonnée, durée d'appel bornée, aucun accès au système (WASI sans
//! fichiers, réseau ni variables d'environnement). Une extension qui dépasse ses limites ou plante est
//! déchargée ; l'hôte et Atlas continuent. L'hôte tourne dans son propre processus (`main.rs`) et
//! dialogue avec Atlas en JSON, une ligne par message.
//!
//! Le système n'est accessible que par l'API, droit par droit (`system.rs`) : fichiers du projet,
//! réseau, programmes, secrets. Chaque accès réseau, programme ou secret est signalé à Atlas
//! (`access`), accordé ou refusé.

mod system;

use std::collections::HashMap;
use std::path::{Component as PathPart, Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::anyhow;
use serde_json::{Value, json};
use wasmtime::component::{Component, HasSelf, Linker, ResourceTable};
use wasmtime::{Config, Engine, ResourceLimiter, Store, StoreLimits, StoreLimitsBuilder};
use wasmtime_wasi::{WasiCtx, WasiCtxView, WasiView};

wasmtime::component::bindgen!({ world: "extension", path: "wit" });

use atlas::api::{editor, net, process, secrets, settings, types, window, workspace};

/// Mémoire maximale d'une extension.
pub const MEMORY_LIMIT: usize = 64 << 20;
/// Pas de l'horloge qui interrompt les appels trop longs.
const TICK: Duration = Duration::from_millis(10);
/// Durée maximale d'un appel (activation, commande) dans le code de l'extension ; le temps passé
/// dans l'API (réseau, programmes, questions à Atlas) n'est pas compté.
const CALL_LIMIT: Duration = Duration::from_secs(5);
const CALL_TICKS: u64 = 500;
/// Temps total dans l'API pendant un appel : au-delà, les accès sont refusés (Atlas attend 60 s).
const API_BUDGET: Duration = Duration::from_secs(40);
/// Appel lent (code de l'extension seul) : signalé à Atlas, qui propose de désactiver l'extension.
const SLOW_CALL: Duration = Duration::from_secs(1);
/// Appels les plus lents gardés par extension.
const SLOWEST_KEPT: usize = 5;

/// Limites de mémoire, et mémoire réservée par l'extension (le profileur la relève).
struct Limits {
    inner: StoreLimits,
    reserved: usize,
}

impl ResourceLimiter for Limits {
    fn memory_growing(
        &mut self,
        current: usize,
        desired: usize,
        maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        let ok = self.inner.memory_growing(current, desired, maximum)?;
        if ok {
            self.reserved += desired.saturating_sub(current);
        }
        Ok(ok)
    }

    fn memory_grow_failed(&mut self, error: wasmtime::Error) -> wasmtime::Result<()> {
        self.inner.memory_grow_failed(error)
    }

    fn table_growing(
        &mut self,
        current: usize,
        desired: usize,
        maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        self.inner.table_growing(current, desired, maximum)
    }

    fn table_grow_failed(&mut self, error: wasmtime::Error) -> wasmtime::Result<()> {
        self.inner.table_grow_failed(error)
    }

    fn instances(&self) -> usize {
        self.inner.instances()
    }

    fn tables(&self) -> usize {
        self.inner.tables()
    }

    fn memories(&self) -> usize {
        self.inner.memories()
    }
}

/// Mesures d'une extension depuis le lancement de l'hôte (profileur).
#[derive(Default)]
struct Profile {
    loads: u32,
    /// Dernier chargement : composant (compilation ou cache), puis démarrage et `activate`.
    compile: Duration,
    activate: Duration,
    /// Mémoire réservée (instance actuelle) et la plus haute vue.
    memory: usize,
    peak_memory: usize,
    calls: u32,
    /// Temps cumulé dans le code de l'extension, et dans l'API (réseau, programmes, Atlas).
    code: Duration,
    api: Duration,
    /// Arrêts (durée, mémoire, plantage) et appels lents.
    stops: u32,
    slow: u32,
    /// Appels les plus lents (code de l'extension), du plus lent au moins lent.
    slowest: Vec<(String, Duration, Duration)>,
}

impl Profile {
    fn record(&mut self, label: &str, code: Duration, api: Duration) {
        self.calls += 1;
        self.code += code;
        self.api += api;
        if code >= SLOW_CALL {
            self.slow += 1;
        }
        let at = self.slowest.partition_point(|(_, c, _)| *c >= code);
        if at < SLOWEST_KEPT {
            self.slowest.insert(at, (label.to_string(), code, api));
            self.slowest.truncate(SLOWEST_KEPT);
        }
    }

    fn set_memory(&mut self, memory: usize) {
        self.memory = memory;
        self.peak_memory = self.peak_memory.max(memory);
    }

    fn to_json(&self, extension: &str, loaded: bool) -> Value {
        let ms = |d: Duration| d.as_millis() as u64;
        json!({
            "extension": extension,
            "loaded": loaded,
            "loads": self.loads,
            "compileMs": ms(self.compile),
            "activateMs": ms(self.activate),
            "memory": if loaded { self.memory } else { 0 },
            "peakMemory": self.peak_memory,
            "calls": self.calls,
            "codeMs": ms(self.code),
            "apiMs": ms(self.api),
            "stops": self.stops,
            "slow": self.slow,
            "slowest": self.slowest.iter().map(|(label, code, api)| json!({
                "label": label, "codeMs": ms(*code), "apiMs": ms(*api),
            })).collect::<Vec<_>>(),
        })
    }
}

/// Message envoyé à Atlas sans qu'il l'ait demandé (notification d'une extension).
pub type Notify = Arc<dyn Fn(Value) + Send + Sync>;
/// Requête à Atlas pendant un appel d'extension (éditeur, paramètres) : méthode, paramètres → réponse.
pub type Call = Arc<dyn Fn(&str, Value) -> Result<Value, String> + Send + Sync>;

/// Contexte d'un appel : projet ouvert et droits accordés à l'extension.
#[derive(Clone, Debug, Default)]
pub struct Context {
    pub root: Option<PathBuf>,
    pub permissions: Vec<String>,
}

impl Context {
    pub fn from_params(p: &Value) -> Self {
        Context {
            root: p["root"]
                .as_str()
                .filter(|r| !r.is_empty())
                .map(PathBuf::from),
            permissions: p["permissions"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|v| v.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default(),
        }
    }
}

struct State {
    extension: String,
    notify: Notify,
    call: Call,
    ctx: Context,
    /// Début de l'appel en cours, et temps passé depuis dans l'API.
    call_started: Instant,
    api_time: Duration,
    limits: Limits,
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

fn level_name(level: types::Level) -> &'static str {
    match level {
        types::Level::Info => "info",
        types::Level::Warning => "warning",
        types::Level::Error => "error",
    }
}

impl State {
    fn allow(&self, permission: &str) -> Result<(), String> {
        if self.ctx.permissions.iter().any(|p| p == permission) {
            Ok(())
        } else {
            Err(format!("droit « {permission} » non accordé"))
        }
    }

    /// Chemin du projet désigné par `rel` ; refusé s'il en sort (`..`, absolu, lien vers l'extérieur).
    fn project_path(&self, rel: &str) -> Result<PathBuf, String> {
        let root = self.ctx.root.as_ref().ok_or("aucun projet ouvert")?;
        let inside = !rel.is_empty()
            && Path::new(rel)
                .components()
                .all(|c| matches!(c, PathPart::Normal(_) | PathPart::CurDir));
        if !inside {
            return Err(format!("chemin refusé : {rel}"));
        }
        Ok(root.join(rel))
    }

    fn check_inside(&self, path: &Path) -> Result<(), String> {
        let root = self.ctx.root.as_ref().ok_or("aucun projet ouvert")?;
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        let real = path.canonicalize().map_err(|e| e.to_string())?;
        if real.starts_with(&root) {
            Ok(())
        } else {
            Err("chemin hors du projet".into())
        }
    }

    fn ask(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let mut params = params;
        params["extension"] = json!(self.extension);
        let started = Instant::now();
        let result = (self.call)(method, params);
        self.api_time += started.elapsed();
        result
    }
}

impl State {
    fn begin_call(&mut self) {
        self.call_started = Instant::now();
        self.api_time = Duration::ZERO;
    }

    /// Accès au système : droit vérifié par `allowed`, signalé à Atlas, temps décompté.
    fn access<T>(
        &mut self,
        kind: &str,
        target: &str,
        allowed: bool,
        permission: &str,
        f: impl FnOnce(&mut Self) -> Result<T, String>,
    ) -> Result<T, String> {
        (self.notify)(json!({
            "method": "access",
            "params": { "extension": self.extension, "kind": kind, "target": target, "allowed": allowed },
        }));
        if !allowed {
            return Err(format!("droit « {permission} » non accordé"));
        }
        if self.api_time > API_BUDGET {
            return Err("trop de temps passé dans l'API pendant cet appel".into());
        }
        let started = Instant::now();
        let result = f(self);
        self.api_time += started.elapsed();
        result
    }

    fn has(&self, permission: &str) -> bool {
        self.ctx.permissions.iter().any(|p| p == permission)
    }
}

impl types::Host for State {}

impl net::Host for State {
    fn fetch(&mut self, request: net::Request) -> Result<net::Response, String> {
        let host = system::https_host(&request.url)?;
        let allowed = system::domain_allowed(&self.ctx.permissions, &host);
        self.access("net", &request.url, allowed, &format!("net:{host}"), |_| {
            let r = system::fetch(
                &request.method,
                &request.url,
                &request.headers,
                request.body,
            )?;
            Ok(net::Response {
                status: r.status,
                headers: r.headers,
                body: r.body,
            })
        })
    }
}

impl process::Host for State {
    fn run(
        &mut self,
        program: String,
        args: Vec<String>,
        cwd: Option<String>,
    ) -> Result<process::Output, String> {
        if !system::valid_program(&program) {
            return Err(format!("programme refusé (nom simple attendu) : {program}"));
        }
        let permission = format!("process:{program}");
        let allowed = self.has(&permission);
        let target = std::iter::once(program.as_str())
            .chain(args.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join(" ");
        self.access("process", &target, allowed, &permission, |s| {
            let dir = match cwd.as_deref() {
                Some(rel) => s.project_path(rel)?,
                None => s.ctx.root.clone().ok_or("aucun projet ouvert")?,
            };
            s.check_inside(&dir)?;
            let out = system::run_program(&program, &args, &dir)?;
            Ok(process::Output {
                code: out.code,
                stdout: String::from_utf8_lossy(&out.stdout).into(),
                stderr: String::from_utf8_lossy(&out.stderr).into(),
            })
        })
    }
}

impl State {
    fn secret<T>(
        &mut self,
        action: &str,
        key: &str,
        f: impl FnOnce(&str, &str) -> Result<T, String>,
    ) -> Result<T, String> {
        if !system::valid_secret_key(key) {
            return Err(format!("nom de secret refusé : {key}"));
        }
        let allowed = self.has("secrets");
        let extension = self.extension.clone();
        self.access(
            "secrets",
            &format!("{action} {key}"),
            allowed,
            "secrets",
            |_| f(&extension, key),
        )
    }
}

impl secrets::Host for State {
    fn get(&mut self, key: String) -> Result<Option<String>, String> {
        self.secret("lecture", &key, system::secret_get)
    }

    fn set(&mut self, key: String, value: String) -> Result<(), String> {
        self.secret("écriture", &key, |e, k| system::secret_set(e, k, &value))
    }

    fn delete(&mut self, key: String) -> Result<(), String> {
        self.secret("suppression", &key, system::secret_delete)
    }
}

impl editor::Host for State {
    fn active_file(&mut self) -> Result<Option<String>, String> {
        self.allow("workspace:read")?;
        Ok(self
            .ask("editor.activeFile", json!({}))?
            .as_str()
            .map(String::from))
    }

    fn selection(&mut self) -> Result<Option<String>, String> {
        self.allow("workspace:read")?;
        Ok(self
            .ask("editor.selection", json!({}))?
            .as_str()
            .map(String::from))
    }

    fn replace_selection(&mut self, text: String) -> Result<(), String> {
        self.allow("workspace:write")?;
        self.ask("editor.replaceSelection", json!({ "text": text }))
            .map(|_| ())
    }
}

impl workspace::Host for State {
    fn read_file(&mut self, path: String) -> Result<String, String> {
        self.allow("workspace:read")?;
        let full = self.project_path(&path)?;
        self.check_inside(&full)?;
        std::fs::read_to_string(&full).map_err(|e| format!("{path} : {e}"))
    }

    fn write_file(&mut self, path: String, text: String) -> Result<(), String> {
        self.allow("workspace:write")?;
        let full = self.project_path(&path)?;
        let dir = full.parent().ok_or("chemin refusé")?;
        std::fs::create_dir_all(dir).map_err(|e| format!("{path} : {e}"))?;
        self.check_inside(dir)?;
        std::fs::write(&full, text).map_err(|e| format!("{path} : {e}"))?;
        // Atlas recharge le fichier s'il est ouvert.
        (self.notify)(
            json!({ "method": "fileWritten", "params": { "extension": self.extension, "path": full } }),
        );
        Ok(())
    }
}

impl settings::Host for State {
    fn get(&mut self, key: String) -> Option<String> {
        self.ask("settings.get", json!({ "key": key }))
            .ok()
            .filter(|v| !v.is_null())
            .map(|v| v.to_string())
    }
}

impl window::Host for State {
    fn show_message(&mut self, level: types::Level, message: String) {
        let level = level_name(level);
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
    call: Call,
    loaded: HashMap<String, Loaded>,
    /// Composants compilés par chemin, avec la clé de leur contenu.
    compiled: HashMap<PathBuf, (u64, Component)>,
    cache: Option<PathBuf>,
    profiles: HashMap<String, Profile>,
}

impl Host {
    pub fn new(notify: Notify, call: Call) -> anyhow::Result<Self> {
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
            call,
            loaded: HashMap::new(),
            compiled: HashMap::new(),
            profiles: HashMap::new(),
            cache: None,
        })
    }

    /// Charge et active l'extension si ce n'est pas déjà fait.
    /// Dossier où garder les composants compilés : une extension TypeScript (moteur JavaScript
    /// embarqué, environ 11 Mo) n'est compilée qu'une fois, au lieu de quelques secondes à chaque
    /// lancement de l'hôte. Les fichiers inutilisés depuis 30 jours sont retirés.
    pub fn with_cache(mut self, dir: PathBuf) -> Self {
        let old = std::time::SystemTime::now() - Duration::from_secs(30 * 24 * 3600);
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let stale = entry
                .metadata()
                .and_then(|m| m.modified())
                .is_ok_and(|t| t < old);
            if stale && entry.path().extension().is_some_and(|x| x == "cwasm") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        self.cache = Some(dir);
        self
    }

    /// Composant compilé de `path` : déjà en mémoire (rechargement après un arrêt), lu dans le cache,
    /// ou compilé (puis mis en cache).
    fn component(&mut self, path: &Path) -> anyhow::Result<Component> {
        use std::hash::{Hash, Hasher};
        let bytes =
            std::fs::read(path).map_err(|e| anyhow!("{} illisible : {e}", path.display()))?;
        let key = {
            let mut h = std::hash::DefaultHasher::new();
            bytes.hash(&mut h);
            self.engine.precompile_compatibility_hash().hash(&mut h);
            env!("CARGO_PKG_VERSION").hash(&mut h);
            h.finish()
        };
        if let Some((k, c)) = self.compiled.get(path)
            && *k == key
        {
            return Ok(c.clone());
        }
        let file = self
            .cache
            .as_ref()
            .map(|d| d.join(format!("{key:016x}.cwasm")));
        // SAFETY : fichier écrit par `serialize` de cet hôte, dans le dossier de cache d'Atlas ; la
        // clé couvre le composant, la version de l'hôte et la compatibilité du moteur. Illisible ou
        // incompatible : recompilé.
        let cached = file
            .as_ref()
            .filter(|f| f.is_file())
            .and_then(|f| std::fs::read(f).ok())
            // Lu en mémoire plutôt que projeté : le fichier n'est pas verrouillé (Windows).
            .and_then(|data| unsafe { Component::deserialize(&self.engine, data) }.ok());
        let component = match cached {
            Some(c) => {
                if let Some(f) = &file
                    && let Ok(handle) = std::fs::File::options().write(true).open(f)
                {
                    let _ = handle.set_modified(std::time::SystemTime::now());
                }
                c
            }
            None => {
                let c = Component::new(&self.engine, &bytes)
                    .map_err(|e| anyhow!("{} illisible : {e}", path.display()))?;
                if let (Some(f), Ok(data)) = (&file, c.serialize()) {
                    let tmp = f.with_extension("tmp");
                    let written = f
                        .parent()
                        .is_some_and(|d| std::fs::create_dir_all(d).is_ok())
                        && std::fs::write(&tmp, data).is_ok();
                    if written {
                        let _ = std::fs::rename(&tmp, f);
                    }
                }
                c
            }
        };
        self.compiled
            .insert(path.to_path_buf(), (key, component.clone()));
        Ok(component)
    }

    pub fn load(&mut self, extension: &str, path: &Path, ctx: &Context) -> anyhow::Result<()> {
        if let Some(loaded) = self.loaded.get_mut(extension) {
            loaded.store.data_mut().ctx = ctx.clone();
            return Ok(());
        }
        let started = Instant::now();
        let component = self.component(path)?;
        let compiled = Instant::now();
        // WASI sans rien : ni fichiers, ni réseau, ni variables d'environnement ; les erreurs de
        // l'extension (panique Rust) vont dans le journal de l'hôte.
        let wasi = WasiCtx::builder().inherit_stderr().build();
        let state = State {
            extension: extension.to_string(),
            notify: self.notify.clone(),
            call: self.call.clone(),
            ctx: ctx.clone(),
            call_started: Instant::now(),
            api_time: Duration::ZERO,
            limits: Limits {
                inner: StoreLimitsBuilder::new()
                    .memory_size(MEMORY_LIMIT)
                    .trap_on_grow_failure(true)
                    .build(),
                reserved: 0,
            },
            wasi,
            table: ResourceTable::new(),
        };
        let mut store = Store::new(&self.engine, state);
        store.limiter(|s| &mut s.limits);
        // Arrivé à échéance : l'appel est interrompu si le code de l'extension a dépassé
        // `CALL_LIMIT`, sinon l'échéance est repoussée de ce qui lui reste.
        store.epoch_deadline_callback(|ctx| {
            let s = ctx.data();
            let used = s.call_started.elapsed().saturating_sub(s.api_time);
            match CALL_LIMIT.checked_sub(used) {
                Some(left) if !left.is_zero() => Ok(wasmtime::UpdateDeadline::Continue(
                    (left.as_millis() / TICK.as_millis()).max(1) as u64,
                )),
                _ => Err(wasmtime::Trap::Interrupt.into()),
            }
        });
        store.data_mut().begin_call();
        store.set_epoch_deadline(CALL_TICKS);
        let profile = self.profiles.entry(extension.to_string()).or_default();
        profile.loads += 1;
        profile.compile = compiled - started;
        let bindings = Extension::instantiate(&mut store, &component, &self.linker)
            .and_then(|b| b.call_activate(&mut store).map(|r| (b, r)));
        profile.activate = compiled.elapsed();
        profile.set_memory(store.data().limits.reserved);
        let bindings = match bindings {
            Ok((b, Ok(()))) => b,
            Ok((_, Err(e))) => return Err(anyhow!("{extension} : activation refusée : {e}")),
            Err(e) => {
                profile.stops += 1;
                return Err(anyhow!(
                    "{extension} : activation interrompue : {}",
                    describe(&e)
                ));
            }
        };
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

    /// Appelle l'extension, chargée au besoin. Une extension qui plante, dépasse sa mémoire ou sa
    /// durée est déchargée : elle sera rechargée au prochain appel.
    fn call<T>(
        &mut self,
        extension: &str,
        path: &Path,
        ctx: &Context,
        label: &str,
        f: impl FnOnce(&Extension, &mut Store<State>) -> wasmtime::Result<T>,
    ) -> anyhow::Result<T> {
        self.load(extension, path, ctx)?;
        let loaded = self.loaded.get_mut(extension).expect("chargée juste avant");
        loaded.last_used = std::time::Instant::now();
        loaded.store.data_mut().begin_call();
        loaded.store.set_epoch_deadline(CALL_TICKS);
        let result = f(&loaded.bindings, &mut loaded.store);
        let s = loaded.store.data();
        let api = s.api_time;
        let code = s.call_started.elapsed().saturating_sub(api);
        let memory = s.limits.reserved;
        let profile = self.profiles.entry(extension.to_string()).or_default();
        profile.record(label, code, api);
        profile.set_memory(memory);
        if code >= SLOW_CALL {
            (self.notify)(json!({
                "method": "slowCall",
                "params": { "extension": extension, "label": label, "codeMs": code.as_millis() as u64 },
            }));
        }
        match result {
            Ok(result) => Ok(result),
            Err(e) => {
                profile.stops += 1;
                self.loaded.remove(extension);
                Err(anyhow!("{label} interrompue : {}", describe(&e)))
            }
        }
    }

    pub fn run_command(
        &mut self,
        extension: &str,
        path: &Path,
        ctx: &Context,
        command: &str,
        args: &str,
    ) -> anyhow::Result<String> {
        self.call(extension, path, ctx, command, |b, store| {
            b.call_run_command(store, command, args)
        })?
        .map_err(|e| anyhow!("{command} : {e}"))
    }

    /// Problèmes de `file` (chemin relatif au projet) relevés par l'extension, au format LSP.
    pub fn diagnose(
        &mut self,
        extension: &str,
        path: &Path,
        ctx: &Context,
        file: &str,
        text: &str,
    ) -> anyhow::Result<Vec<Value>> {
        let list = self.call(extension, path, ctx, "analyse", |b, store| {
            b.call_diagnose(store, file, text)
        })?;
        Ok(list
            .into_iter()
            .take(1000)
            .map(|d| {
                json!({
                    "range": {
                        "start": { "line": d.line, "character": d.column },
                        "end": { "line": d.end_line, "character": d.end_column },
                    },
                    "severity": match d.severity {
                        types::Level::Error => 1,
                        types::Level::Warning => 2,
                        types::Level::Info => 3,
                    },
                    "message": d.message.chars().take(2000).collect::<String>(),
                    "source": extension,
                })
            })
            .collect())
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
    /// Mesures de chaque extension appelée depuis le lancement de l'hôte.
    pub fn profile(&self) -> Value {
        let mut ids: Vec<&String> = self.profiles.keys().collect();
        ids.sort();
        Value::Array(
            ids.into_iter()
                .map(|id| self.profiles[id].to_json(id, self.loaded.contains_key(id)))
                .collect(),
        )
    }

    pub fn handle(&mut self, request: &Value) -> Value {
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let p = &request["params"];
        let s = |key: &str| p[key].as_str().unwrap_or_default().to_string();
        let ctx = Context::from_params(p);
        let result = match request["method"].as_str().unwrap_or_default() {
            "load" => self
                .load(&s("extension"), Path::new(&s("path")), &ctx)
                .map(|()| Value::Null),
            "runCommand" => {
                let args = if p["args"].is_null() {
                    "null".to_string()
                } else {
                    p["args"].to_string()
                };
                self.run_command(
                    &s("extension"),
                    Path::new(&s("path")),
                    &ctx,
                    &s("command"),
                    &args,
                )
                .map(|out| serde_json::from_str(&out).unwrap_or(Value::String(out)))
            }
            "diagnose" => self
                .diagnose(
                    &s("extension"),
                    Path::new(&s("path")),
                    &ctx,
                    &s("file"),
                    &s("text"),
                )
                .map(Value::from),
            "unload" => Ok(Value::Bool(self.unload(&s("extension")))),
            "profile" => Ok(self.profile()),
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
        let call: Call = Arc::new(|method: &str, params: Value| match method {
            "editor.selection" => Ok(json!("abc é")),
            "editor.replaceSelection" => {
                assert_eq!(params["text"], "ABC É");
                Ok(Value::Null)
            }
            "settings.get" if params["key"] == "hello.marker" => Ok(json!("FIXME")),
            _ => Ok(Value::Null),
        });
        let host = Host::new(Arc::new(move |v| sink.lock().unwrap().push(v)), call).unwrap();
        (host, seen)
    }

    fn state(root: Option<&Path>, permissions: &[&str]) -> State {
        State {
            extension: "a.b".into(),
            notify: Arc::new(|_| {}),
            call: Arc::new(|_, _| Ok(Value::Null)),
            ctx: Context {
                root: root.map(Into::into),
                permissions: permissions.iter().map(|p| p.to_string()).collect(),
            },
            call_started: Instant::now(),
            api_time: Duration::ZERO,
            limits: Limits {
                inner: StoreLimitsBuilder::new().build(),
                reserved: 0,
            },
            wasi: WasiCtx::builder().build(),
            table: ResourceTable::new(),
        }
    }

    #[test]
    fn droits_et_chemins_du_projet() {
        let dir = std::env::temp_dir().join(format!("atlas-ext-host-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut s = state(Some(&dir), &[]);
        let e = workspace::Host::read_file(&mut s, "a.txt".into()).unwrap_err();
        assert!(e.contains("workspace:read"), "{e}");
        assert!(
            editor::Host::selection(&mut s)
                .unwrap_err()
                .contains("non accordé")
        );

        let mut s = state(Some(&dir), &["workspace:read", "workspace:write"]);
        workspace::Host::write_file(&mut s, "sous/a.txt".into(), "x".into()).unwrap();
        assert_eq!(
            workspace::Host::read_file(&mut s, "sous/a.txt".into()).unwrap(),
            "x"
        );
        for bad in ["../dehors.txt", "", "sous/../../x"] {
            let e = workspace::Host::read_file(&mut s, bad.into()).unwrap_err();
            assert!(e.contains("refusé"), "{bad} : {e}");
        }
        let absolute = dir.join("a.txt").display().to_string();
        assert!(workspace::Host::write_file(&mut s, absolute, "x".into()).is_err());
        assert!(!dir.join("a.txt").exists());

        let mut s = state(None, &["workspace:read"]);
        let e = workspace::Host::read_file(&mut s, "a.txt".into()).unwrap_err();
        assert!(e.contains("aucun projet"), "{e}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn profil_appels_les_plus_lents() {
        let mut p = Profile::default();
        let ms = Duration::from_millis;
        for (label, code) in [
            ("a", 5),
            ("b", 1200),
            ("c", 30),
            ("d", 1),
            ("e", 30),
            ("f", 900),
            ("g", 2),
        ] {
            p.record(label, ms(code), ms(10));
        }
        let labels: Vec<&str> = p.slowest.iter().map(|(l, _, _)| l.as_str()).collect();
        assert_eq!(labels, ["b", "f", "c", "e", "a"]);
        assert_eq!((p.calls, p.slow), (7, 1));
        assert_eq!(p.code, ms(2168));
        assert_eq!(p.api, ms(70));
        p.set_memory(10);
        p.set_memory(4);
        assert_eq!((p.memory, p.peak_memory), (4, 10));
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
        let granted = Context {
            root: None,
            permissions: vec!["workspace:read".into(), "workspace:write".into()],
        };
        let run = |host: &mut Host, command: &str| {
            host.run_command("acme.hello", &path, &granted, command, "null")
        };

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
        let methods: Vec<Value> = seen
            .lock()
            .unwrap()
            .iter()
            .map(|m| m["method"].clone())
            .collect();
        assert_eq!(methods, ["showMessage", "slowCall", "showMessage"]);
        assert_eq!(seen.lock().unwrap()[1]["params"]["label"], "hello.loop");
        let e = run(&mut host, "hello.unknown").unwrap_err().to_string();
        assert!(e.contains("commande inconnue"), "{e}");

        // Sélection lue puis remplacée par Atlas (questions de l'hôte).
        assert_eq!(run(&mut host, "hello.upper").unwrap(), "5");
        let e = host
            .run_command(
                "acme.hello",
                &path,
                &Context::default(),
                "hello.upper",
                "null",
            )
            .unwrap_err()
            .to_string();
        assert!(e.contains("non accordé"), "{e}");
        // Programme, réseau, secret : refusés sans droit (et notés dans le journal).
        for (command, permission) in [
            ("hello.git", "process:git"),
            ("hello.zen", "net:api.github.com"),
            ("hello.secret", "secrets"),
        ] {
            let e = run(&mut host, command).unwrap_err().to_string();
            assert!(e.contains(&format!("« {permission} » non accordé")), "{e}");
        }
        let refused: Vec<Value> = seen
            .lock()
            .unwrap()
            .iter()
            .filter(|m| m["method"] == "access")
            .cloned()
            .collect();
        assert_eq!(refused.len(), 3);
        assert_eq!(refused[0]["params"]["target"], "git --version");
        assert_eq!(refused[0]["params"]["allowed"], false);
        assert_eq!(refused[1]["params"]["kind"], "net");
        // Accordé : `git` lancé à la racine du projet (présent là où ces tests tournent).
        let git = Context {
            root: Some(std::env::temp_dir()),
            permissions: vec!["process:git".into()],
        };
        assert_eq!(
            host.run_command("acme.hello", &path, &git, "hello.git", "null")
                .unwrap(),
            "0"
        );

        // Analyse : le marqueur vient du paramètre `hello.marker`.
        let found = host
            .diagnose(
                "acme.hello",
                &path,
                &granted,
                "a.md",
                "ok\n  é FIXME là\nTODO",
            )
            .unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(
            found[0]["range"]["start"],
            json!({ "line": 1, "character": 4 })
        );
        assert_eq!(found[0]["range"]["end"]["character"], 9);
        assert_eq!(found[0]["source"], "acme.hello");

        // Profil : chargements, appels, arrêts, mémoire réservée, appel le plus lent.
        let profile = host.profile();
        let p = &profile[0];
        assert_eq!(p["extension"], "acme.hello");
        assert_eq!(p["loaded"], true);
        assert_eq!(p["loads"], 3, "{p}");
        assert_eq!(p["stops"], 2, "{p}");
        assert_eq!(p["slow"], 1, "{p}");
        assert!(p["calls"].as_u64().unwrap() >= 8, "{p}");
        assert!(p["memory"].as_u64().unwrap() > 0, "{p}");
        assert!(p["peakMemory"].as_u64().unwrap() >= 60 << 20, "{p}");
        assert_eq!(p["slowest"][0]["label"], "hello.loop");
        assert!(p["slowest"][0]["codeMs"].as_u64().unwrap() >= 4900, "{p}");
        assert!(p["slowest"].as_array().unwrap().len() <= SLOWEST_KEPT);

        assert!(host.unload_idle(Duration::from_secs(600)).is_empty());
        assert_eq!(host.unload_idle(Duration::ZERO), ["acme.hello"]);
        assert_eq!(host.profile()[0]["loaded"], false);
        assert_eq!(host.profile()[0]["memory"], 0);
        assert!(!host.is_loaded("acme.hello"));
    }

    #[test]
    fn cache_des_composants_compiles() {
        let Some(path) = example() else {
            eprintln!("ATLAS_TEST_EXTENSION absent : test sauté");
            return;
        };
        let dir = std::env::temp_dir().join(format!("atlas-ext-cache-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let ctx = Context::default();
        let cached = || -> Vec<PathBuf> {
            std::fs::read_dir(&dir)
                .unwrap()
                .flatten()
                .map(|e| e.path())
                .collect()
        };
        let (host1, _) = host();
        let mut host1 = host1.with_cache(dir.clone());
        host1.load("acme.hello", &path, &ctx).unwrap();
        let files = cached();
        assert_eq!(files.len(), 1, "{files:?}");
        assert!(files[0].extension().is_some_and(|x| x == "cwasm"));
        // Autre lancement : lu dans le cache ; illisible : recompilé.
        let (host2, _) = host();
        let mut host2 = host2.with_cache(dir.clone());
        host2.load("acme.hello", &path, &ctx).unwrap();
        std::fs::write(&files[0], b"abime").unwrap();
        let (host3, _) = host();
        let mut host3 = host3.with_cache(dir.clone());
        host3.load("acme.hello", &path, &ctx).unwrap();
        assert!(std::fs::read(&files[0]).unwrap().len() > 100, "réécrit");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
