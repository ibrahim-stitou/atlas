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

mod api;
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

/// Exports facultatifs (`language-provider`, `view-provider`) : liés seulement si le composant les
/// fournit. Les imports sont ceux du monde `extension`.
mod full {
    wasmtime::component::bindgen!({
        world: "extension-full",
        path: "wit",
        with: {
            "atlas:api/types": crate::atlas::api::types,
            "atlas:api/window": crate::atlas::api::window,
            "atlas:api/editor": crate::atlas::api::editor,
            "atlas:api/workspace": crate::atlas::api::workspace,
            "atlas:api/settings": crate::atlas::api::settings,
            "atlas:api/net": crate::atlas::api::net,
            "atlas:api/process": crate::atlas::api::process,
            "atlas:api/secrets": crate::atlas::api::secrets,
            "atlas:api/terminal": crate::atlas::api::terminal,
            "atlas:api/views": crate::atlas::api::views,
        },
    });
}

use full::exports::atlas::api::{language_provider, view_provider};

use atlas::api::{net, process, secrets, settings, types};

/// Version de l'API (`wit/atlas.wit`) ; les extensions compilées pour une 0.1.x antérieure marchent.
pub const API_VERSION: &str = "0.1.1";
/// Mémoire maximale d'une extension.
pub const MEMORY_LIMIT: usize = 64 << 20;
/// Pas de l'horloge qui interrompt les appels trop longs.
const TICK: Duration = Duration::from_millis(10);
/// Durée maximale d'un appel (activation, commande) dans le code de l'extension ; le temps passé
/// dans l'API (réseau, programmes, questions à Atlas) n'est pas compté.
const CALL_LIMIT: Duration = Duration::from_secs(5);
const CALL_TICKS: u64 = 500;
/// Temps total dans l'API pendant un appel (questions à l'utilisateur comprises) : au-delà, les
/// accès sont refusés. Atlas attend 300 s une réponse de l'hôte.
const API_BUDGET: Duration = Duration::from_secs(150);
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

impl settings::Host for State {
    fn get(&mut self, key: String) -> Option<String> {
        self.ask("settings.get", json!({ "key": key }))
            .ok()
            .filter(|v| !v.is_null())
            .map(|v| v.to_string())
    }
}

struct Loaded {
    store: Store<State>,
    bindings: Bindings,
    last_used: std::time::Instant,
}

/// Exports du composant : ceux du monde `extension`, et les facultatifs qu'il fournit.
struct Bindings {
    base: Extension,
    language: Option<language_provider::Guest>,
    views: Option<view_provider::Guest>,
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
        let bindings = self
            .instantiate(&mut store, &component)
            .and_then(|b| b.base.call_activate(&mut store).map(|r| (b, r)));
        let profile = self.profiles.entry(extension.to_string()).or_default();
        profile.loads += 1;
        profile.compile = compiled - started;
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

    /// Instance du composant, avec ses exports facultatifs s'il les fournit (versions compatibles
    /// de l'API comprises).
    fn instantiate(
        &self,
        store: &mut Store<State>,
        component: &Component,
    ) -> wasmtime::Result<Bindings> {
        let pre = self.linker.instantiate_pre(component)?;
        let language = language_provider::GuestIndices::new(&pre).ok();
        let views = view_provider::GuestIndices::new(&pre).ok();
        let instance = pre.instantiate(&mut *store)?;
        Ok(Bindings {
            base: Extension::new(&mut *store, &instance)?,
            language: language
                .map(|i| i.load(&mut *store, &instance))
                .transpose()?,
            views: views.map(|i| i.load(&mut *store, &instance)).transpose()?,
        })
    }

    /// Appelle l'extension, chargée au besoin. Une extension qui plante, dépasse sa mémoire ou sa
    /// durée est déchargée : elle sera rechargée au prochain appel.
    fn call<T>(
        &mut self,
        extension: &str,
        path: &Path,
        ctx: &Context,
        label: &str,
        f: impl FnOnce(&Bindings, &mut Store<State>) -> wasmtime::Result<T>,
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
            b.base.call_run_command(store, command, args)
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
            b.base.call_diagnose(store, file, text)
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

    /// Fonctions de langage de l'extension (`language-provider`), si elle les exporte.
    fn language<T>(
        &mut self,
        extension: &str,
        path: &Path,
        ctx: &Context,
        label: &str,
        f: impl FnOnce(&language_provider::Guest, &mut Store<State>) -> wasmtime::Result<T>,
    ) -> anyhow::Result<T> {
        self.load(extension, path, ctx)?;
        if self.loaded[extension].bindings.language.is_none() {
            return Err(anyhow!(
                "{extension} n'exporte pas language-provider (monde extension-language)"
            ));
        }
        self.call(extension, path, ctx, label, |b, store| {
            f(b.language.as_ref().expect("vérifié avant"), store)
        })
    }

    /// Fonctions de langage : `feature` vaut `complete`, `hover`, `codeActions` ou `format`.
    pub fn language_feature(
        &mut self,
        extension: &str,
        path: &Path,
        ctx: &Context,
        feature: &str,
        p: &Value,
    ) -> anyhow::Result<Value> {
        let doc = api::document_of(&p["document"]).map_err(|e| anyhow!(e))?;
        Ok(match feature {
            "complete" => {
                let at = api::position_of(&p["at"]).map_err(|e| anyhow!(e))?;
                let items = self.language(extension, path, ctx, "complétion", |g, s| {
                    g.call_complete(s, &doc, at)
                })?;
                items.iter().take(500).map(api::completion_json).collect()
            }
            "hover" => {
                let at = api::position_of(&p["at"]).map_err(|e| anyhow!(e))?;
                let text = self.language(extension, path, ctx, "survol", |g, s| {
                    g.call_hover(s, &doc, at)
                })?;
                json!(text.map(|t| t.chars().take(20_000).collect::<String>()))
            }
            "codeActions" => {
                let range = api::range_of(&p["range"]).map_err(|e| anyhow!(e))?;
                let actions = self.language(extension, path, ctx, "actions de code", |g, s| {
                    g.call_code_actions(s, &doc, range)
                })?;
                actions.iter().take(50).map(api::action_json).collect()
            }
            "format" => {
                let edits = self.language(extension, path, ctx, "mise en forme", |g, s| {
                    g.call_format(s, &doc)
                })?;
                edits.iter().take(100_000).map(api::edit_json).collect()
            }
            other => return Err(anyhow!("fonction de langage inconnue : {other}")),
        })
    }

    /// Vues de l'extension (`view-provider`) : `children` d'un arbre, ou message d'un panneau.
    pub fn view_call(
        &mut self,
        extension: &str,
        path: &Path,
        ctx: &Context,
        method: &str,
        p: &Value,
    ) -> anyhow::Result<Value> {
        self.load(extension, path, ctx)?;
        if self.loaded[extension].bindings.views.is_none() {
            return Err(anyhow!(
                "{extension} n'exporte pas view-provider (monde extension-views)"
            ));
        }
        let s = |k: &str| p[k].as_str().unwrap_or_default().to_string();
        let (view, parent, panel, message) = (
            s("view"),
            p["parent"].as_str().map(String::from),
            s("panel"),
            s("message"),
        );
        match method {
            "treeChildren" => {
                let items = self.call(extension, path, ctx, &format!("vue {view}"), |b, st| {
                    let g = b.views.as_ref().expect("vérifié avant");
                    g.call_children(st, &view, parent.as_deref())
                })?;
                Ok(items.iter().take(5000).map(api::tree_item_json).collect())
            }
            "panelMessage" => {
                self.call(
                    extension,
                    path,
                    ctx,
                    &format!("panneau {panel}"),
                    |b, st| {
                        let g = b.views.as_ref().expect("vérifié avant");
                        g.call_panel_message(st, &panel, &message)
                    },
                )?;
                Ok(Value::Null)
            }
            other => Err(anyhow!("méthode de vue inconnue : {other}")),
        }
    }

    /// Traite une requête `{ id, method, params }` ; renvoie la réponse `{ id, result | error }`.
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
            "language" => self.language_feature(
                &s("extension"),
                Path::new(&s("path")),
                &ctx,
                &s("feature"),
                p,
            ),
            "treeChildren" | "panelMessage" => {
                let method = request["method"].as_str().unwrap_or_default();
                self.view_call(&s("extension"), Path::new(&s("path")), &ctx, method, p)
            }
            "ping" => Ok(json!({ "version": env!("CARGO_PKG_VERSION"), "api": API_VERSION })),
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
    use crate::atlas::api::{editor, workspace};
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
        assert_eq!(r["result"]["api"], API_VERSION);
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

    /// API 0.1.1 : questions, barre d'état, décorations, terminal, fonctions de langage, vue en
    /// arbre et panneau. Sautée pour un composant compilé pour 0.1.0 (sans exports facultatifs).
    #[test]
    fn extension_exemple_api_0_1_1() {
        let Some(path) = example() else {
            eprintln!("ATLAS_TEST_EXTENSION absent : test sauté");
            return;
        };
        let dir = std::env::temp_dir().join(format!("atlas-api-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let text = "x FIXME y  \nok\n";
        std::fs::write(dir.join("a.md"), text).unwrap();
        std::fs::write(dir.join("b.md"), "rien").unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let asked = Arc::new(Mutex::new(Vec::<Value>::new()));
        let (sink, log) = (seen.clone(), asked.clone());
        let call: Call = Arc::new(move |method: &str, params: Value| {
            log.lock()
                .unwrap()
                .push(json!({ "method": method, "params": params }));
            Ok(match method {
                "window.quickPick" if params["placeholder"] == "Tâche à lancer" => {
                    assert_eq!(params["items"][1]["detail"], "cargo");
                    json!("cargo test")
                }
                "terminal.tasks" => json!([
                    { "label": "cargo build", "source": "cargo", "group": "build" },
                    { "label": "cargo test", "source": "cargo", "group": "test" },
                ]),
                "window.quickPick" => {
                    assert_eq!(params["items"].as_array().unwrap().len(), 3);
                    json!("FIXME")
                }
                "window.inputBox" => json!("Ana"),
                "window.ask" => {
                    assert_eq!(params["message"], "Ana, signaler « FIXME » ?");
                    json!("Oui")
                }
                "editor.activeDocument" => {
                    json!({ "path": "a.md", "language": "markdown", "text": "x FIXME y  \nok\n" })
                }
                "settings.get" if params["key"] == "hello.marker" => json!("FIXME"),
                _ => Value::Null,
            })
        });
        let mut host = Host::new(Arc::new(move |v| sink.lock().unwrap().push(v)), call).unwrap();
        let ctx = Context {
            root: Some(dir.clone()),
            permissions: vec![
                "workspace:read".into(),
                "workspace:write".into(),
                "terminal".into(),
            ],
        };
        let base = json!({
            "extension": "acme.hello",
            "path": path,
            "root": dir,
            "permissions": ctx.permissions,
        });
        let request = |extra: Value| {
            let mut p = base.clone();
            p.as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            p
        };
        let doc = json!({ "path": "a.md", "language": "markdown", "text": text });
        let r = host.handle(
            &json!({ "id": 1, "method": "language", "params": request(json!({
            "feature": "complete", "document": doc, "at": { "line": 1, "character": 0 },
        })) }),
        );
        if r["error"]
            .as_str()
            .is_some_and(|e| e.contains("n'exporte pas"))
        {
            eprintln!("composant 0.1.0 : exports facultatifs absents, test sauté");
            return;
        }
        let items = r["result"].as_array().unwrap_or_else(|| panic!("{r}"));
        assert_eq!(items.len(), 3);
        assert_eq!(items[0]["kind"], "keyword");
        assert_eq!(items[0]["insertText"], "TODO: ");
        let language = |host: &mut Host, extra: Value| {
            let mut p = json!({ "document": doc });
            p.as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            let feature = p["feature"].as_str().unwrap().to_string();
            host.language_feature("acme.hello", &path, &ctx, &feature, &p)
                .unwrap()
        };
        let hover = language(
            &mut host,
            json!({ "feature": "hover", "at": { "line": 0, "character": 3 } }),
        );
        assert!(hover.as_str().unwrap().contains("FIXME"), "{hover}");
        let none = language(
            &mut host,
            json!({ "feature": "hover", "at": { "line": 1, "character": 0 } }),
        );
        assert!(none.is_null());
        let line0 =
            json!({ "start": { "line": 0, "character": 0 }, "end": { "line": 0, "character": 0 } });
        let actions = language(
            &mut host,
            json!({ "feature": "codeActions", "range": line0 }),
        );
        assert_eq!(actions[0]["title"], "Retirer « FIXME »");
        assert_eq!(actions[0]["edits"][0]["range"]["end"]["character"], 7);
        assert_eq!(actions[0]["edits"][0]["newText"], "");
        let edits = language(&mut host, json!({ "feature": "format" }));
        assert_eq!(edits.as_array().unwrap().len(), 1);
        assert_eq!(edits[0]["range"]["start"]["character"], 9);
        assert_eq!(edits[0]["range"]["end"]["character"], 11);

        // Vue en arbre : fichiers qui portent le marqueur, puis leurs lignes.
        let tree = |host: &mut Host, parent: Value| {
            let p = json!({ "view": "hello.markers", "parent": parent });
            host.view_call("acme.hello", &path, &ctx, "treeChildren", &p)
                .unwrap()
        };
        let files = tree(&mut host, Value::Null);
        assert_eq!(files.as_array().unwrap().len(), 1, "{files}");
        assert_eq!(
            (files[0]["id"].as_str(), files[0]["expandable"].as_bool()),
            (Some("a.md"), Some(true))
        );
        assert_eq!(files[0]["description"], "1");
        let lines = tree(&mut host, json!("a.md"));
        assert_eq!(lines[0]["id"], "a.md#0");
        assert_eq!(lines[0]["command"], "hello.openMarker");

        let run = |host: &mut Host, command: &str, args: &str| {
            host.run_command("acme.hello", &path, &ctx, command, args)
        };
        assert_eq!(run(&mut host, "hello.ask", "null").unwrap(), "\"Oui\"");
        assert_eq!(run(&mut host, "hello.decorate", "null").unwrap(), "1");
        assert_eq!(run(&mut host, "hello.find", "null").unwrap(), "2");
        assert_eq!(run(&mut host, "hello.terminal", "null").unwrap(), "\"ok\"");
        assert_eq!(
            run(&mut host, "hello.task", "null").unwrap(),
            "\"cargo test\""
        );
        assert_eq!(
            run(&mut host, "hello.openMarker", "\"a.md#0\"").unwrap(),
            "\"ok\""
        );
        // Fournisseur de contexte `@marqueurs` : réponse JSON, `null` quand rien ne correspond.
        let provided: Value =
            serde_json::from_str(&run(&mut host, "hello.markersContext", "\"\"").unwrap()).unwrap();
        assert_eq!(provided["title"], "Lignes qui portent « FIXME » (1)");
        assert_eq!(provided["body"], "a.md:1 x FIXME y");
        assert_eq!(
            run(&mut host, "hello.markersContext", "\"autre\"").unwrap(),
            "null"
        );
        // Vérification du lot de Claude : un constat par ligne marquée, fichier absent ignoré.
        let args = r#"{"files":["a.md","b.md","absent.md"]}"#;
        let found: Value =
            serde_json::from_str(&run(&mut host, "hello.checkMarkers", args).unwrap()).unwrap();
        assert_eq!(
            found,
            json!([{ "path": "a.md", "line": 0, "severity": "warning", "message": "« FIXME » laissé dans le code" }])
        );
        assert_eq!(run(&mut host, "hello.panel", "null").unwrap(), "\"ok\"");
        let p = json!({ "panel": "hello.panel", "message": "ping" });
        host.view_call("acme.hello", &path, &ctx, "panelMessage", &p)
            .unwrap();

        let asked = asked.lock().unwrap().clone();
        let find = |m: &str| {
            asked
                .iter()
                .find(|a| a["method"] == m)
                .cloned()
                .unwrap_or_else(|| panic!("{m}"))
        };
        assert_eq!(find("terminal.run")["params"]["commandLine"], "git status");
        assert_eq!(find("terminal.run")["params"]["cwd"], json!(dir));
        assert_eq!(find("terminal.runTask")["params"]["label"], "cargo test");
        assert_eq!(
            find("editor.openFile")["params"]["path"],
            json!(dir.join("a.md"))
        );
        assert_eq!(find("editor.openFile")["params"]["line"], 0);
        let seen = seen.lock().unwrap().clone();
        let note = |m: &str| {
            seen.iter()
                .find(|n| n["method"] == m)
                .cloned()
                .unwrap_or_else(|| panic!("{m}"))
        };
        assert_eq!(note("setStatus")["params"]["text"], "Bonjour : FIXME");
        let decorations = note("setDecorations")["params"].clone();
        assert_eq!(decorations["path"], json!(dir.join("a.md")));
        assert_eq!(decorations["decorations"][0]["style"], "highlight");
        assert_eq!(
            decorations["decorations"][0]["range"]["start"]["character"],
            2
        );
        assert_eq!(note("showPanel")["params"]["id"], "hello.panel");
        assert_eq!(note("panelMessage")["params"]["message"], "pong n° 1");
        assert_eq!(note("access")["params"]["kind"], "terminal");

        // Sans le droit `terminal` : refusé.
        let no_terminal = Context {
            permissions: vec!["workspace:read".into()],
            ..ctx.clone()
        };
        let e = host
            .run_command("acme.hello", &path, &no_terminal, "hello.terminal", "null")
            .unwrap_err()
            .to_string();
        assert!(e.contains("« terminal » non accordé"), "{e}");
        let e = host
            .run_command("acme.hello", &path, &no_terminal, "hello.task", "null")
            .unwrap_err()
            .to_string();
        assert!(e.contains("« terminal » non accordé"), "{e}");
        let _ = std::fs::remove_dir_all(&dir);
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
