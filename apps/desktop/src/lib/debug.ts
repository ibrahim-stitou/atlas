// Débogueur : client Debug Adapter Protocol, état de la session, points d'arrêt dans l'éditeur.
// Séquence vérifiée avec debugpy : initialize → launch → (événement initialized) →
// setBreakpoints → configurationDone → réponse de launch.
import { invoke } from "@tauri-apps/api/core";
import { notifyError, notifyInfo, notifyWarning } from "./notify";
import { appendOutput } from "./output";
import { listen } from "@tauri-apps/api/event";
import { type EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter, hoverTooltip, ViewPlugin } from "@codemirror/view";
import { hoverExpression } from "./debugLogic";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, produce, reconcile } from "solid-js/store";
import {
  type Adapter,
  adapterFor,
  adapterForType,
  cargoBinary,
  connectTarget,
  dapError,
  type JavaMain,
  javaLaunchRequest,
  latestExtension,
  nativePath,
  NODE_BRIDGE,
  pickMainClass,
  relayArgs,
  TCP_BRIDGE,
  toggleLine,
} from "./debugLogic";
import { javaDebugClient } from "./lsp";
import { toUri } from "./uri";
import { runTask } from "./tasks";
import { openPick, promptText, setSettingsView, showPanel, showSidebar } from "./ui";
import { homeDir, join } from "@tauri-apps/api/path";
import { fs } from "./ipc";
import { settings } from "./settings";
import { activePath, docPath, eachView, editorHooks, openFile, saveAll, setError, tabPathOf, workspace } from "./workspace";

export type DebugStatus = "inactive" | "starting" | "running" | "stopped";
export interface Frame {
  id: number;
  name: string;
  line: number;
  column: number;
  path?: string;
}
export interface Scope {
  name: string;
  variablesReference: number;
  expensive?: boolean;
}
export interface Variable {
  name: string;
  value: string;
  type?: string;
  variablesReference: number;
}
export interface OutputLine {
  category: string;
  text: string;
}

export const [debugStatus, setDebugStatus] = createSignal<DebugStatus>("inactive");
export const [frames, setFrames] = createSignal<Frame[]>([]);
export const [currentFrame, setCurrentFrame] = createSignal<Frame | null>(null);
export const [scopes, setScopes] = createSignal<Scope[]>([]);
export const [stopReason, setStopReason] = createSignal("");
export const [output, setOutput] = createStore<OutputLine[]>([]);
/** Points d'arrêt : chemin du fichier → lignes (à partir de 1). */
export const [breakpoints, setBreakpoints] = createStore<Record<string, number[]>>({});

/** Options d'un point d'arrêt (clé « chemin#ligne ») : condition, nombre de passages, message de log. */
export interface BreakpointOptions {
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
}
export const [bpOptions, setBpOptions] = createStore<Record<string, BreakpointOptions>>({});
const bpKey = (path: string, line: number) => `${path}#${line}`;
export const breakpointOptions = (path: string, line: number): BreakpointOptions | undefined => bpOptions[bpKey(path, line)];

/** Filtres d'exception proposés par le dernier adaptateur (« exceptions levées », « non interceptées »…). */
export interface ExceptionFilter {
  filter: string;
  label: string;
  default?: boolean;
}
const readJson = <T,>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
};
export const [exceptionFilters, setExceptionFilters] = createSignal<ExceptionFilter[]>(readJson("atlas.exceptionFilters", []));
/** Filtres cochés ; null tant que l'utilisateur n'a rien choisi (valeurs par défaut de l'adaptateur). */
const [chosenFilters, setChosenFilters] = createSignal<string[] | null>(readJson("atlas.exceptionFilters.enabled", null));
export const enabledFilters = () => chosenFilters() ?? exceptionFilters().filter((f) => f.default).map((f) => f.filter);

export function toggleExceptionFilter(filter: string) {
  const cur = enabledFilters();
  const next = cur.includes(filter) ? cur.filter((f) => f !== filter) : [...cur, filter];
  setChosenFilters(next);
  localStorage.setItem("atlas.exceptionFilters.enabled", JSON.stringify(next));
  if (session) void sendExceptionFilters(session).catch(() => {});
}

/** Capacités annoncées par l'adaptateur de la session en cours. */
let capabilities: { supportsSetVariable?: boolean; supportsSetExpression?: boolean; supportsEvaluateForHovers?: boolean } = {};

function noteCapabilities(caps: typeof capabilities & { exceptionBreakpointFilters?: ExceptionFilter[] }) {
  capabilities = caps;
  const filters = (caps.exceptionBreakpointFilters ?? []).map(({ filter, label, default: d }) => ({ filter, label, default: d }));
  setExceptionFilters(filters);
  localStorage.setItem("atlas.exceptionFilters", JSON.stringify(filters));
}

async function sendExceptionFilters(s: Session) {
  const known = new Set(exceptionFilters().map((f) => f.filter));
  if (known.size) await s.request("setExceptionBreakpoints", { filters: enabledFilters().filter((f) => known.has(f)) });
}

const MAX_OUTPUT = 2000;
function pushOutput(category: string, text: string) {
  // Erreurs de l'adaptateur : aussi dans le journal « Débogueur » de la vue Sortie.
  if (category === "stderr") appendOutput("Débogueur", text.replace(/\n$/, ""));
  setOutput(
    produce((o) => {
      o.push({ category, text });
      if (o.length > MAX_OUTPUT) o.splice(0, o.length - MAX_OUTPUT);
    }),
  );
}

// ── Session ─────────────────────────────────────────────────────────────────

interface Waiter {
  resolve: (body: any) => void;
  reject: (e: Error) => void;
}

class Session {
  private seq = 0;
  readonly pending = new Map<number, Waiter>();
  onInitialized?: () => void;
  /** Session parente (js-debug lance chaque programme dans une session enfant). */
  parent?: Session;
  /** Connexion d'une session enfant (requête inverse startDebugging). */
  child?: { command: string; args: string[]; cwd: string; type: string };
  constructor(readonly id: number) {}

  request(command: string, args: unknown = {}): Promise<any> {
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
      const message = JSON.stringify({ seq, type: "request", command, arguments: args });
      invoke("dap_send", { id: this.id, message }).catch((e) => {
        this.pending.delete(seq);
        reject(new Error(String(e)));
      });
    });
  }

  /** Réponse à une requête de l'adaptateur (runInTerminal… non pris en charge). */
  refuse(request: { seq: number; command: string }, success = false) {
    const message = JSON.stringify({
      seq: ++this.seq,
      type: "response",
      request_seq: request.seq,
      command: request.command,
      success,
      ...(success ? {} : { message: "non pris en charge par Atlas" }),
    });
    void invoke("dap_send", { id: this.id, message }).catch(() => {});
  }

  rejectAll(reason: string) {
    for (const w of this.pending.values()) w.reject(new Error(reason));
    this.pending.clear();
  }
}

const sessions = new Map<number, Session>();
/** Adaptateurs restés d'une page précédente (WebView rechargée) : arrêtés avant d'en lancer d'autres. */
const previousAdaptersStopped = invoke("dap_stop_all").catch(() => {});
let session: Session | null = null;
let threadId: number | null = null;

void listen<{ id: number; message: string }>("dap://message", (e) => {
  const s = sessions.get(e.payload.id);
  if (s) handle(s, JSON.parse(e.payload.message));
});
void listen<number>("dap://exit", (e) => {
  const s = sessions.get(e.payload);
  if (!s) return;
  if (s === session && debugStatus() === "starting") {
    const adapter = adapterFor(activePath() ?? "");
    notifyError(
      `L'adaptateur de débogage s'est arrêté au démarrage.${adapter ? ` Installez-le : ${adapter.install}` : ""}`,
      adapter ? [{ label: "Copier la commande", run: () => void navigator.clipboard.writeText(adapter.install) }] : [],
    );
  }
  appendOutput("Débogueur", `Adaptateur arrêté (session ${s.id}).`);
  s.rejectAll("adaptateur arrêté");
  sessions.delete(s.id);
  if (s === session) {
    ended();
    for (let p = s.parent; p; p = p.parent) {
      sessions.delete(p.id);
      void invoke("dap_stop", { id: p.id });
    }
  }
});

function handle(s: Session, m: any) {
  if (m.type === "response") {
    const w = s.pending.get(m.request_seq);
    s.pending.delete(m.request_seq);
    if (m.success) w?.resolve(m.body ?? {});
    else w?.reject(new Error(dapError(m)));
  } else if (m.type === "request") {
    if (m.command === "startDebugging" && s.child) {
      s.refuse(m, true);
      void startChild(s, m.arguments ?? {});
    } else s.refuse(m);
  } else if (m.type === "event" && s === session) {
    onEvent(s, m.event, m.body ?? {});
  }
}

function onEvent(s: Session, event: string, body: any) {
  switch (event) {
    case "initialized":
      s.onInitialized?.();
      break;
    case "output":
      if (body.category !== "telemetry" && body.output) pushOutput(body.category ?? "console", body.output);
      break;
    case "stopped":
      threadId = body.threadId ?? threadId;
      setStopReason(body.description ?? body.reason ?? "");
      setDebugStatus("stopped");
      void loadStack().catch((e) => pushOutput("stderr", `${e.message}\n`));
      break;
    case "continued":
      running();
      break;
    case "exited":
      pushOutput("console", `\nProcessus terminé (code ${body.exitCode}).\n`);
      break;
    case "terminated":
      void stopDebugging();
      break;
  }
}

function running() {
  setDebugStatus("running");
  setFrames([]);
  setScopes([]);
  setCurrentFrame(null);
  showExecLine();
}

function ended() {
  session = null;
  threadId = null;
  running();
  setDebugStatus("inactive");
}

export interface CustomLaunch {
  /** Nom affiché (configuration de launch.json). */
  name?: string;
  /** Fichier qui choisit l'adaptateur (sans `type`), et affiché dans les messages. */
  program: string;
  /** Type de launch.json (debugpy, python…), prioritaire sur l'extension de `program`. */
  type?: string;
  request?: "launch" | "attach";
  launch: (cwd: string) => Record<string, unknown>;
}

/** Script d'un adaptateur fourni par une extension : réglage, sinon extensions de VS Code, Cursor, VSCodium… */
async function findExtensionScript(ext: NonNullable<Adapter["extension"]>): Promise<string | null> {
  const configured = settings[ext.setting].trim();
  if (configured) return invoke<string | null>("lsp_find", { names: [configured] });
  const home = await homeDir();
  for (const dir of [[".atlas", "adapters"], [".lumen", "adapters"], ...[".vscode", ".cursor", ".vscode-oss", ".windsurf", ".vscode-insiders"].map((d) => [d, "extensions"])]) {
    const root = await join(home, ...dir);
    const names = await fs.listDir(root).then((es) => es.map((e) => e.name), () => [] as string[]);
    // Dossier versionné d'extension (id-1.2.3), ou décompressé sous son nom (~/.atlas/adapters/js-debug).
    for (const found of [latestExtension(names, ext.id), names.find((n) => n.toLowerCase() === ext.id)]) {
      if (!found) continue;
      const file = await join(root, found, ...ext.file.split("/"));
      const script = await invoke<string | null>("lsp_find", { names: [file, `${file}.exe`] });
      if (script) return script;
    }
  }
  return null;
}

/** Arguments du processus adaptateur : relais éventuel vers un adaptateur serveur. */
function adapterArgs(adapter: Adapter, script: string | null, port: number): string[] {
  const bridge = adapter.extension?.bridge;
  if (!script) return adapter.args;
  if (bridge === "jsdebug") return ["-e", NODE_BRIDGE, "jsdebug", script, String(port)];
  if (bridge === "listen") return ["-e", NODE_BRIDGE, "listen", script, ...(adapter.extension?.serverArgs ?? [])];
  return [script, ...adapter.args];
}

/** Lance `cargo <args>` dans un terminal ; false si la compilation échoue. */
async function cargo(args: string[], cwd: string): Promise<boolean> {
  const code = await runTask({ label: args.join(" "), source: "cargo", command: `cargo ${args.join(" ")}`, cwd });
  if (code !== 0) notifyWarning("La compilation a échoué : débogage annulé.");
  return code === 0;
}

/** Compile le crate du fichier `file` et renvoie le chemin de son binaire de débogage. */
async function buildRust(file: string, root: string): Promise<string | null> {
  // Séparateurs mêlés possibles (dossier ouvert avec « / », chemins enfants en « \ ») : on travaille
  // en « / », accepté aussi par Windows, et on rend le séparateur du dossier pour cargo et le binaire.
  const windows = /^[a-z]:/i.test(root) || root.includes("\\");
  const s = windows ? "\\" : "/";
  const top = root.replace(/\\/g, "/").replace(/\/+$/, "");
  let dir = file.replace(/\\/g, "/");
  dir = dir.slice(0, dir.lastIndexOf("/"));
  let toml: string | null = null;
  while (dir.length >= top.length) {
    toml = await fs.readFile(`${dir}/Cargo.toml`).catch(() => null);
    if (toml !== null && cargoBinary(toml)) break;
    toml = null;
    dir = dir.slice(0, dir.lastIndexOf("/"));
  }
  const bin = toml && cargoBinary(toml);
  if (!bin) return void notifyWarning("Aucun Cargo.toml avec un binaire au-dessus de ce fichier."), null;
  const native = (p: string) => p.replace(/\//g, s);
  if (!(await cargo(["build", "--bin", bin], native(dir)))) return null;
  const exe = windows ? `${bin}.exe` : bin;
  return invoke<string | null>("lsp_find", { names: [native(`${dir}/target/debug/${exe}`), native(`${top}/target/debug/${exe}`)] });
}

/** Débogue le fichier actif, ou `custom` (configuration de launch.json, test…). */
let lastStart: { custom?: CustomLaunch; file?: string } | null = null;
/** Nom de ce qui est débogué (barre d'état). */
export const [debugTarget, setDebugTarget] = createSignal("");

export async function startDebugging(custom?: CustomLaunch, file?: string) {
  if (session) {
    if (debugStatus() === "stopped") await continueExecution();
    return;
  }
  const program = custom?.program ?? file ?? activePath();
  const root = workspace();
  if (!program || !root) return void notifyInfo("Ouvrez le fichier à déboguer.");
  const adapter = custom?.type ? adapterForType(custom.type) : adapterFor(program);
  if (!adapter) return void notifyWarning("Pas de débogueur pour ce type de fichier (Python pour l'instant).");
  const command = await invoke<string | null>("lsp_find", { names: adapter.commands });
  const script = adapter.extension ? await findExtensionScript(adapter.extension) : null;
  if (adapter.extension && (!command || !script)) {
    return void notifyError(!command ? "Node.js est introuvable dans le PATH : il exécute l'adaptateur de débogage." : adapter.install, [
      { label: "Ouvrir les réglages", run: () => setSettingsView({ query: "Adaptateur" }) },
    ]);
  }
  if (!command) {
    return void notifyError(`${adapter.commands[0]} est introuvable dans le PATH. Installation : ${adapter.install}`, [{ label: "Copier la commande", run: () => void navigator.clipboard.writeText(adapter.install) }]);
  }
  lastStart = { custom, file: program };
  setDebugTarget(custom?.name ?? program.split(/[\\/]/).pop() ?? "");
  await saveAll();
  setOutput(reconcile([]));
  setDebugStatus("starting");
  showSidebar("debug");
  try {
    await previousAdaptersStopped;
    const body = custom?.launch(root);
    // Attacher à `debugpy --listen` : le client DAP se connecte directement au port, via un pont.
    const target = adapter.type === "python" && custom?.request === "attach" && body ? connectTarget(body) : null;
    // Rust : compile d'abord ; le programme lancé est le binaire.
    let launchProgram = program;
    if (adapter.build === "cargo" && body) {
      const c = body.cargo as { args?: unknown } | undefined;
      delete body.cargo;
      if (Array.isArray(c?.args) && !(await cargo(c.args.map(String), root))) return void ended();
      if (typeof body.program === "string" && root.includes("\\") && !/\.\w+$/.test(body.program)) body.program += ".exe";
    } else if (adapter.build === "cargo") {
      const bin = await buildRust(program, root);
      if (!bin) return void ended();
      launchProgram = bin;
    }
    // Après une éventuelle compilation (affichée dans le terminal) : la console de la session.
    showPanel("debug");
    const port = 20000 + Math.floor(Math.random() * 30000);
    // Java : JDT LS résout la classe principale et le classpath, puis ouvre le port DAP.
    const java = adapter.server === "jdtls" ? await prepareJava(program, root, body, custom?.request === "attach") : null;
    if (adapter.server === "jdtls" && !java) return void ended();
    const args = java ? relayArgs(command, java.port) : target ? ["-c", TCP_BRIDGE, target[0], String(target[1])] : adapterArgs(adapter, script, port);
    // Les relais (-e / -c) sont des scripts : seuls leurs arguments sont utiles dans la sortie.
    const shown = args[0] === "-e" || args[0] === "-c" ? ["(relais)", ...args.slice(2)] : args;
    appendOutput("Débogueur", `Lancement : ${[command, ...shown].join(" ")}`);
    const id = await invoke<number>("dap_start", { command, args, cwd: root });
    const s = (session = new Session(id));
    sessions.set(id, s);
    const initialized = new Promise<void>((resolve) => (s.onInitialized = resolve));
    noteCapabilities(await s.request("initialize", INITIALIZE(adapter.type)));
    const base = custom?.request === "attach" ? { type: adapter.type, request: "attach" } : { ...adapter.launch(program, root), program: undefined };
    if (adapter.extension?.bridge === "jsdebug") s.child = { command, args: ["-e", NODE_BRIDGE, "connect", String(port)], cwd: root, type: adapter.type };
    const request: Record<string, unknown> = java?.request ?? (body ? { ...base, ...body } : adapter.launch(launchProgram, root));
    // CodeLLDB lit sa console comme des commandes LLDB (« x » = lire la mémoire) : on évalue des
    // expressions, comme les autres débogueurs ; une commande LLDB reste possible avec « ` ».
    if (adapter.type === "lldb") request._adapterSettings ??= { consoleMode: "evaluate" };
    const launched = s.request(custom?.request ?? "launch", request);
    await Promise.race([initialized, launched]);
    for (const path of Object.keys(breakpoints)) await sendBreakpoints(path).catch(() => {});
    await sendExceptionFilters(s).catch(() => {});
    await s.request("configurationDone");
    await launched;
    if (debugStatus() === "starting") setDebugStatus("running");
  } catch (e) {
    if (session) {
      pushOutput("stderr", `${e instanceof Error ? e.message : e}\n`);
      setError(`Débogage : ${e instanceof Error ? e.message : e}`);
      await stopDebugging();
    }
  }
}

/**
 * Prépare une session Java dans JDT LS (greffon java-debug) : compilation, classe principale et
 * classpath pour « launch », puis le port DAP. null (après un message) si c'est impossible.
 */
async function prepareJava(program: string, root: string, body: Record<string, unknown> | undefined, attach: boolean): Promise<{ port: number; request: Record<string, unknown> } | null> {
  appendOutput("Débogueur", "Serveur Java : préparation du débogueur…");
  const fail = (message: string) => (notifyError(message, [{ label: "Voir la sortie", run: () => showPanel("output") }]), null);
  const server = await javaDebugClient().catch((e) => (appendOutput("Débogueur", `${e instanceof Error ? e.message : e}`), null));
  if (!server) return fail("Le serveur Java (Eclipse JDT LS) n'a pas démarré : installez-le depuis la barre d'état (Java 21 ou plus récent requis).");
  const exec = <T>(command: string, ...args: unknown[]): Promise<T> => server.request("workspace/executeCommand", { command, arguments: args });
  try {
    let request: Record<string, unknown>;
    if (attach) request = { ...body, type: "java", request: "attach" };
    else {
      const { mainClass, projectName, ...extra } = body ?? {};
      let main: JavaMain | null =
        typeof mainClass === "string" && mainClass ? { mainClass, projectName: typeof projectName === "string" && projectName ? projectName : undefined } : null;
      if (!main) {
        const mains = (await exec<JavaMain[] | null>("vscode.java.resolveMainClass", toUri(root))) ?? [];
        main = pickMainClass(mains, program) ?? (mains.length ? await chooseMain(mains) : null);
        if (!main) return mains.length ? null : (notifyWarning("Aucune classe avec une méthode main dans ce projet."), null);
      }
      // 0 : échec, 1 : réussi, 2 : avec des erreurs, 3 : annulé.
      const status = await exec<number>("vscode.java.buildWorkspace", JSON.stringify({ mainClass: main.mainClass, projectName: main.projectName, isFullBuild: false })).catch(() => 1);
      if (status === 3) return null;
      if (status !== 1) notifyWarning("Le projet contient des erreurs de compilation : le programme peut échouer (voir Problèmes).");
      const classpath = await exec<[string[], string[]]>("vscode.java.resolveClasspath", main.mainClass, main.projectName ?? null);
      request = javaLaunchRequest(main, classpath, root, extra);
      appendOutput("Débogueur", `Classe principale : ${main.mainClass}${main.projectName ? ` (${main.projectName})` : ""}`);
    }
    const port = await exec<number>("vscode.java.startDebugSession");
    if (!Number.isInteger(port) || port <= 0) return fail("Le serveur Java n'a pas ouvert de session de débogage.");
    return { port, request };
  } catch (e) {
    return fail(`Débogueur Java : ${e instanceof Error ? e.message : e}`);
  }
}

/** Choix de la classe principale quand le projet en a plusieurs ; null si le choix est annulé. */
function chooseMain(mains: JavaMain[]): Promise<JavaMain | null> {
  return new Promise((resolve) =>
    openPick({
      placeholder: "Classe principale à déboguer",
      items: mains.map((m, i) => ({ id: String(i), label: m.mainClass.split(".").pop() ?? m.mainClass, detail: m.mainClass })),
      onAccept: (id) => resolve(mains[Number(id)] ?? null),
      onCancel: () => resolve(null),
    }),
  );
}

const INITIALIZE = (adapterID: string) => ({
  clientID: "atlas",
  clientName: "Atlas",
  adapterID,
  locale: "fr",
  linesStartAt1: true,
  columnsStartAt1: true,
  pathFormat: "path",
  supportsVariableType: true,
  supportsStartDebuggingRequest: true,
});

/** Session enfant demandée par l'adaptateur : elle devient la session affichée. */
async function startChild(parent: Session, req: { configuration?: Record<string, unknown>; request?: string }) {
  const spec = parent.child!;
  try {
    appendOutput("Débogueur", `Lancement : ${[spec.command, ...spec.args].join(" ")}`);
    const id = await invoke<number>("dap_start", { command: spec.command, args: spec.args, cwd: spec.cwd });
    const c = new Session(id);
    c.parent = parent;
    c.child = spec;
    sessions.set(id, c);
    session = c;
    const initialized = new Promise<void>((resolve) => (c.onInitialized = resolve));
    noteCapabilities(await c.request("initialize", INITIALIZE(spec.type)));
    const launched = c.request(req.request ?? "launch", req.configuration ?? {});
    await Promise.race([initialized, launched]);
    for (const path of Object.keys(breakpoints)) await sendBreakpoints(path).catch(() => {});
    await sendExceptionFilters(c).catch(() => {});
    await c.request("configurationDone");
    await launched;
  } catch (e) {
    pushOutput("stderr", `${e instanceof Error ? e.message : e}\n`);
  }
}

/** Relance la dernière session (même configuration ou même fichier). */
export async function restartDebugging() {
  const last = lastStart;
  if (!last) return;
  await stopDebugging();
  await startDebugging(last.custom, last.file);
}

/** Arrête le programme débogué et l'adaptateur (et les sessions parentes). */
export async function stopDebugging() {
  const s = session;
  if (!s) return;
  ended();
  for (let cur: Session | undefined = s; cur; cur = cur.parent) {
    const x = cur;
    await Promise.race([x.request("disconnect", { terminateDebuggee: true }), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
    sessions.delete(x.id);
    x.rejectAll("session terminée");
    void invoke("dap_stop", { id: x.id });
  }
}

function step(command: string) {
  return async () => {
    if (!session || threadId == null || debugStatus() !== "stopped") return;
    const s = session;
    running();
    await s.request(command, { threadId }).catch((e) => pushOutput("stderr", `${e.message}\n`));
  };
}
export const continueExecution = step("continue");
export const stepOver = step("next");
export const stepInto = step("stepIn");
export const stepOut = step("stepOut");

export async function pauseExecution() {
  if (session && debugStatus() === "running") await session.request("pause", { threadId: threadId ?? 1 }).catch(() => {});
}

async function loadStack() {
  const s = session;
  if (!s || threadId == null) return;
  const body = await s.request("stackTrace", { threadId, levels: 50 });
  const list: Frame[] = (body.stackFrames ?? []).map((f: any) => ({
    id: f.id,
    name: f.name,
    line: f.line,
    column: f.column,
    // Chemin de l'onglet déjà ouvert (séparateurs et casse de l'adaptateur pouvant différer).
    path: f.source?.path ? tabPathOf(f.source.path) : undefined,
  }));
  setFrames(list);
  await selectFrame(list.find((f) => f.path) ?? list[0] ?? null);
}

export async function selectFrame(frame: Frame | null) {
  setCurrentFrame(frame);
  setScopes([]);
  if (!frame || !session) return showExecLine();
  if (frame.path) await openFile(frame.path, { line: frame.line, column: Math.max(0, frame.column - 1) });
  showExecLine();
  const body = await session.request("scopes", { frameId: frame.id });
  setScopes(body.scopes ?? []);
}

export async function variables(reference: number): Promise<(Variable & { evaluateName?: string })[]> {
  if (!session) return [];
  const body = await session.request("variables", { variablesReference: reference });
  return body.variables ?? [];
}

export interface Evaluated {
  result: string;
  type?: string;
  variablesReference: number;
  error?: boolean;
}

/** Évalue sans écrire dans la console (expressions surveillées, survol). */
export async function evaluateQuiet(expression: string, context: "watch" | "hover" = "watch"): Promise<Evaluated | null> {
  if (!session || debugStatus() !== "stopped") return null;
  try {
    const body = await session.request("evaluate", { expression, frameId: currentFrame()?.id, context });
    return { result: body.result ?? "", type: body.type, variablesReference: body.variablesReference ?? 0 };
  } catch (e) {
    return { result: e instanceof Error ? e.message : String(e), variablesReference: 0, error: true };
  }
}

/** Change la valeur d'une variable ; renvoie la nouvelle valeur affichée. */
export async function setVariableValue(parent: number, name: string, value: string, evaluateName?: string): Promise<string> {
  if (!session) throw new Error("Aucune session de débogage.");
  if (capabilities.supportsSetVariable) {
    const body = await session.request("setVariable", { variablesReference: parent, name, value });
    bumpVariables();
    return body.value ?? value;
  }
  if (capabilities.supportsSetExpression && evaluateName) {
    const body = await session.request("setExpression", { expression: evaluateName, value, frameId: currentFrame()?.id });
    bumpVariables();
    return body.value ?? value;
  }
  throw new Error("Cet adaptateur ne permet pas de modifier les variables.");
}

/** Incrémenté quand des valeurs changent sans nouvel arrêt (variable modifiée) : vues à rafraîchir. */
export const [variablesVersion, setVariablesVersion] = createSignal(0);
const bumpVariables = () => setVariablesVersion((n) => n + 1);

// Expressions surveillées, gardées d'une session à l'autre.
export const [watches, setWatches] = createSignal<string[]>(readJson("atlas.watches", []));
function saveWatches(list: string[]) {
  setWatches(list);
  localStorage.setItem("atlas.watches", JSON.stringify(list));
}
export async function addWatch(initial = "") {
  const expr = (await promptText("Expression à surveiller", initial))?.trim();
  if (expr) saveWatches([...watches().filter((w) => w !== expr), expr]);
}
export async function editWatch(index: number) {
  const expr = (await promptText("Modifier l'expression surveillée", watches()[index]))?.trim();
  if (expr === undefined) return;
  saveWatches(expr ? watches().map((w, i) => (i === index ? expr : w)) : watches().filter((_, i) => i !== index));
}
export const removeWatch = (index: number) => saveWatches(watches().filter((_, i) => i !== index));

/** Évalue une expression dans le cadre sélectionné (console de débogage). */
export async function evaluate(expression: string) {
  if (!session) return pushOutput("stderr", "Aucune session de débogage.\n");
  pushOutput("input", `› ${expression}\n`);
  try {
    const body = await session.request("evaluate", { expression, frameId: currentFrame()?.id, context: "repl" });
    pushOutput("result", `${body.result}\n`);
  } catch (e) {
    pushOutput("stderr", `${e instanceof Error ? e.message : e}\n`);
  }
}

// ── Points d'arrêt ──────────────────────────────────────────────────────────

async function sendBreakpoints(path: string) {
  if (!session) return;
  const lines = breakpoints[path] ?? [];
  const items = lines.map((line) => {
    const o = breakpointOptions(path, line) ?? {};
    return { line, ...(o.condition ? { condition: o.condition } : {}), ...(o.hitCondition ? { hitCondition: o.hitCondition } : {}), ...(o.logMessage ? { logMessage: o.logMessage } : {}) };
  });
  await session.request("setBreakpoints", { source: { path: nativePath(path) }, breakpoints: items, lines });
}

const storageKey = () => `atlas.breakpoints:${workspace()}`;
function persist() {
  const data = Object.fromEntries(Object.entries(breakpoints).filter(([, l]) => l.length));
  localStorage.setItem(storageKey(), JSON.stringify(data));
  localStorage.setItem(`${storageKey()}:options`, JSON.stringify(bpOptions));
}

/** Déplace les options avec leurs lignes (édition du texte) ou retire celles des lignes supprimées. */
function moveOptions(path: string, old: readonly number[], lines: readonly number[], shifted: boolean) {
  const moved: Record<string, BreakpointOptions> = {};
  old.forEach((line, i) => {
    const o = bpOptions[bpKey(path, line)];
    const to = shifted && old.length === lines.length ? lines[i] : lines.includes(line) ? line : null;
    if (o && to != null) moved[bpKey(path, to)] = o;
  });
  setBpOptions(
    produce((all) => {
      for (const line of old) delete all[bpKey(path, line)];
      Object.assign(all, moved);
    }),
  );
}

function setLines(path: string, lines: number[], fromEditor = false) {
  moveOptions(path, breakpoints[path] ?? [], lines, fromEditor);
  if (lines.length) setBreakpoints(path, lines);
  else setBreakpoints(produce((b) => delete b[path]));
  persist();
  if (!fromEditor) eachView((v) => v.state.facet(docPath) === path && v.dispatch({ effects: setBreakpointLines.of(lines) }));
  void sendBreakpoints(path).catch(() => {});
}

export function toggleBreakpoint(path: string, line: number) {
  setLines(path, toggleLine(breakpoints[path] ?? [], line));
}

/** Pose (ou met à jour) un point d'arrêt avec ses options ; options vides : point d'arrêt simple. */
export function setBreakpointOptions(path: string, line: number, options: BreakpointOptions) {
  const clean = Object.fromEntries(Object.entries(options).filter(([, v]) => v?.trim())) as BreakpointOptions;
  const lines = breakpoints[path] ?? [];
  setBpOptions(
    produce((all) => {
      if (Object.keys(clean).length) all[bpKey(path, line)] = clean;
      else delete all[bpKey(path, line)];
    }),
  );
  if (lines.includes(line)) {
    persist();
    eachView((v) => v.state.facet(docPath) === path && v.dispatch({ effects: setBreakpointLines.of(lines) }));
    void sendBreakpoints(path).catch(() => {});
  } else setLines(path, toggleLine(lines, line));
}

/** Demande la condition, le nombre de passages ou le message d'un point d'arrêt. */
export async function editBreakpoint(path: string, line: number, kind: keyof BreakpointOptions) {
  const titles: Record<keyof BreakpointOptions, string> = {
    condition: `Condition du point d'arrêt (ligne ${line}) : s'arrête quand elle est vraie`,
    hitCondition: `Nombre de passages (ligne ${line}) : ex. 5, >= 10, % 3`,
    logMessage: `Message du logpoint (ligne ${line}) : {expression} est évaluée, sans s'arrêter`,
  };
  const current = breakpointOptions(path, line) ?? {};
  const value = await promptText(titles[kind], current[kind] ?? "");
  if (value === null) return;
  setBreakpointOptions(path, line, { ...current, [kind]: value });
}

export function removeAllBreakpoints() {
  for (const path of Object.keys(breakpoints)) setLines(path, []);
}

createRoot(() =>
  createEffect(
    on(workspace, (root) => {
      void stopDebugging();
      let saved: Record<string, number[]> = {};
      try {
        saved = root ? JSON.parse(localStorage.getItem(storageKey()) ?? "{}") : {};
      } catch {
        /* données illisibles : ignorées */
      }
      setBpOptions(reconcile(root ? readJson(`${storageKey()}:options`, {}) : {}));
      setBreakpoints(reconcile(saved));
    }),
  ),
);

// ── Éditeur ─────────────────────────────────────────────────────────────────

class BreakpointMarker extends GutterMarker {
  constructor(readonly kind: "" | "cond" | "log") {
    super();
  }
  eq(other: GutterMarker) {
    return other instanceof BreakpointMarker && other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-breakpoint${this.kind ? ` ${this.kind}` : ""}`;
    el.title = `${this.kind === "log" ? "Logpoint" : this.kind === "cond" ? "Point d'arrêt conditionnel" : "Point d'arrêt"} (clic pour retirer, clic droit pour les options)`;
    return el;
  }
}
const marker = new BreakpointMarker("");
const MARKERS = { "": marker, cond: new BreakpointMarker("cond"), log: new BreakpointMarker("log") };
const markerFor = (path: string, line: number) => {
  const o = breakpointOptions(path, line);
  return MARKERS[o?.logMessage ? "log" : o?.condition || o?.hitCondition ? "cond" : ""];
};
const setBreakpointLines = StateEffect.define<number[]>();

function buildMarkers(state: EditorState, lines: readonly number[]) {
  const doc = state.doc;
  return RangeSet.of(
    lines.filter((l) => l >= 1 && l <= doc.lines).map((l) => markerFor(state.facet(docPath) ?? "", l).range(doc.line(l).from)),
    true,
  );
}

const breakpointField = StateField.define<RangeSet<GutterMarker>>({
  create: (state) => buildMarkers(state, breakpoints[state.facet(docPath) ?? ""] ?? []),
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setBreakpointLines)) return buildMarkers(tr.state, e.value);
    return tr.docChanged ? set.map(tr.changes) : set;
  },
});

function fieldLines(state: EditorState) {
  const lines: number[] = [];
  state.field(breakpointField).between(0, state.doc.length, (from) => {
    const n = state.doc.lineAt(from).number;
    if (!lines.includes(n)) lines.push(n);
  });
  return lines;
}

const setExecLine = StateEffect.define<number | null>();
const execLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setExecLine)) {
        const n = e.value;
        return n && n <= tr.state.doc.lines ? Decoration.set([execLine.range(tr.state.doc.line(n).from)]) : Decoration.none;
      }
    }
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});
const execLine = Decoration.line({ class: "cm-debug-current" });

function execLineFor(view: EditorView) {
  const f = currentFrame();
  return f && f.path && f.path === view.state.facet(docPath) ? f.line : null;
}

/** Affiche la ligne en cours d'exécution dans les vues concernées. */
function showExecLine() {
  eachView((v) => v.dispatch({ effects: setExecLine.of(execLineFor(v)) }));
}

/** Valeur de l'expression survolée pendant une pause. */
const debugHover = hoverTooltip(async (view, pos) => {
  if (debugStatus() !== "stopped") return null;
  const line = view.state.doc.lineAt(pos);
  const found = hoverExpression(line.text, pos - line.from);
  if (!found) return null;
  const value = await evaluateQuiet(found.expression, capabilities.supportsEvaluateForHovers === false ? "watch" : "hover");
  if (!value || value.error) return null;
  const children = value.variablesReference ? (await variables(value.variablesReference).catch(() => [])).slice(0, 25) : [];
  return {
    pos: line.from + found.from,
    end: line.from + found.to,
    above: true,
    create() {
      const dom = document.createElement("div");
      dom.className = "cm-debug-hover";
      const head = dom.appendChild(document.createElement("div"));
      head.className = "cm-debug-hover-head";
      head.textContent = `${found.expression} = ${value.result}`;
      if (value.type) head.title = value.type;
      for (const c of children) {
        const row = dom.appendChild(document.createElement("div"));
        row.className = "cm-debug-hover-row";
        row.append(Object.assign(document.createElement("span"), { className: "debug-var-name", textContent: c.name }), ` ${c.value}`);
      }
      return { dom };
    },
  };
});

editorHooks.extensions.push(
  debugHover,
  breakpointField,
  execLineField,
  gutter({
    class: "cm-breakpoint-gutter",
    markers: (v) => v.state.field(breakpointField),
    initialSpacer: () => marker,
    renderEmptyElements: true,
    domEventHandlers: {
      mousedown(view, line, event) {
        const path = view.state.facet(docPath);
        if (!path) return false;
        if ((event as MouseEvent).button !== 0) return false;
        toggleBreakpoint(path, view.state.doc.lineAt(line.from).number);
        return true;
      },
      contextmenu(view, line, event) {
        const path = view.state.facet(docPath);
        if (!path) return false;
        event.preventDefault();
        breakpointMenu(path, view.state.doc.lineAt(line.from).number);
        return true;
      },
    },
  }),
  ViewPlugin.define((view) => {
    // Un état d'onglet peut dater d'avant un changement fait ailleurs (liste des points d'arrêt).
    queueMicrotask(() => {
      const path = view.state.facet(docPath);
      if (!path) return;
      const lines = breakpoints[path] ?? [];
      const current = fieldLines(view.state);
      const effects = [setExecLine.of(execLineFor(view))];
      if (current.join() !== lines.join()) effects.push(setBreakpointLines.of(lines) as never);
      view.dispatch({ effects });
    });
    return {
      update(u) {
        if (!u.docChanged) return;
        const path = u.state.facet(docPath);
        if (!path) return;
        const lines = fieldLines(u.state);
        if (lines.join() !== (breakpoints[path] ?? []).join()) setLines(path, lines, true);
      },
    };
  }),
);

/** Menu d'un point d'arrêt (clic droit dans la marge ou commande). */
export function breakpointMenu(path: string, line: number) {
  const has = (breakpoints[path] ?? []).includes(line);
  const o = breakpointOptions(path, line) ?? {};
  openPick({
    placeholder: `Point d'arrêt, ligne ${line}`,
    items: [
      { id: "condition", label: "Condition…", detail: o.condition ?? "" },
      { id: "hitCondition", label: "Nombre de passages…", detail: o.hitCondition ?? "" },
      { id: "logMessage", label: "Logpoint (message sans arrêt)…", detail: o.logMessage ?? "" },
      ...(has && Object.keys(o).length ? [{ id: "plain", label: "Point d'arrêt simple", detail: "retire les options" }] : []),
      ...(has ? [{ id: "remove", label: "Retirer le point d'arrêt", detail: "" }] : []),
    ],
    onAccept: (id) => {
      if (id === "remove") toggleBreakpoint(path, line);
      else if (id === "plain") setBreakpointOptions(path, line, {});
      else void editBreakpoint(path, line, id as keyof BreakpointOptions);
    },
  });
}
