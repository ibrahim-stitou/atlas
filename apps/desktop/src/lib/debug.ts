// Débogueur : client Debug Adapter Protocol, état de la session, points d'arrêt dans l'éditeur.
// Séquence vérifiée avec debugpy : initialize → launch → (événement initialized) →
// setBreakpoints → configurationDone → réponse de launch.
import { invoke } from "@tauri-apps/api/core";
import { notifyError, notifyInfo, notifyWarning } from "./notify";
import { listen } from "@tauri-apps/api/event";
import { type EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter, ViewPlugin } from "@codemirror/view";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, produce, reconcile } from "solid-js/store";
import { type Adapter, adapterFor, adapterForType, cargoBinary, connectTarget, dapError, latestExtension, NODE_BRIDGE, TCP_BRIDGE, toggleLine } from "./debugLogic";
import { runTask } from "./tasks";
import { setSettingsView, showSidebar } from "./ui";
import { homeDir, join } from "@tauri-apps/api/path";
import { fs } from "./ipc";
import { settings } from "./settings";
import { activePath, docPath, eachView, editorHooks, openFile, saveAll, setError, workspace } from "./workspace";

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

const MAX_OUTPUT = 2000;
function pushOutput(category: string, text: string) {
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
      ...(success ? {} : { message: "non pris en charge par Lumen" }),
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
  for (const dir of [[".lumen", "adapters"], ...[".vscode", ".cursor", ".vscode-oss", ".windsurf", ".vscode-insiders"].map((d) => [d, "extensions"])]) {
    const root = await join(home, ...dir);
    const names = await fs.listDir(root).then((es) => es.map((e) => e.name), () => [] as string[]);
    // Dossier versionné d'extension (id-1.2.3), ou décompressé sous son nom (~/.lumen/adapters/js-debug).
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
  const s = root.includes("\\") ? "\\" : "/";
  let dir = file.slice(0, file.lastIndexOf(s));
  let toml: string | null = null;
  while (dir.length >= root.length) {
    toml = await fs.readFile(`${dir}${s}Cargo.toml`).catch(() => null);
    if (toml !== null && cargoBinary(toml)) break;
    toml = null;
    dir = dir.slice(0, dir.lastIndexOf(s));
  }
  const bin = toml && cargoBinary(toml);
  if (!bin) return void notifyWarning("Aucun Cargo.toml avec un binaire au-dessus de ce fichier."), null;
  if (!(await cargo(["build", "--bin", bin], dir))) return null;
  const exe = s === "\\" ? `${bin}.exe` : bin;
  return invoke<string | null>("lsp_find", { names: [`${dir}${s}target${s}debug${s}${exe}`, `${root}${s}target${s}debug${s}${exe}`] });
}

/** Débogue le fichier actif, ou `custom` (configuration de launch.json, test…). */
export async function startDebugging(custom?: CustomLaunch) {
  if (session) {
    if (debugStatus() === "stopped") await continueExecution();
    return;
  }
  const program = custom?.program ?? activePath();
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
    const port = 20000 + Math.floor(Math.random() * 30000);
    const args = target ? ["-c", TCP_BRIDGE, target[0], String(target[1])] : adapterArgs(adapter, script, port);
    const id = await invoke<number>("dap_start", { command, args, cwd: root });
    const s = (session = new Session(id));
    sessions.set(id, s);
    const initialized = new Promise<void>((resolve) => (s.onInitialized = resolve));
    await s.request("initialize", INITIALIZE(adapter.type));
    const base = custom?.request === "attach" ? { type: adapter.type, request: "attach" } : { ...adapter.launch(program, root), program: undefined };
    if (adapter.extension?.bridge === "jsdebug") s.child = { command, args: ["-e", NODE_BRIDGE, "connect", String(port)], cwd: root, type: adapter.type };
    const launched = s.request(custom?.request ?? "launch", body ? { ...base, ...body } : adapter.launch(launchProgram, root));
    await Promise.race([initialized, launched]);
    for (const path of Object.keys(breakpoints)) await sendBreakpoints(path).catch(() => {});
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

const INITIALIZE = (adapterID: string) => ({
  clientID: "lumen",
  clientName: "Lumen",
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
    const id = await invoke<number>("dap_start", { command: spec.command, args: spec.args, cwd: spec.cwd });
    const c = new Session(id);
    c.parent = parent;
    c.child = spec;
    sessions.set(id, c);
    session = c;
    const initialized = new Promise<void>((resolve) => (c.onInitialized = resolve));
    await c.request("initialize", INITIALIZE(spec.type));
    const launched = c.request(req.request ?? "launch", req.configuration ?? {});
    await Promise.race([initialized, launched]);
    for (const path of Object.keys(breakpoints)) await sendBreakpoints(path).catch(() => {});
    await c.request("configurationDone");
    await launched;
  } catch (e) {
    pushOutput("stderr", `${e instanceof Error ? e.message : e}\n`);
  }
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
    path: f.source?.path,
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

export async function variables(reference: number): Promise<Variable[]> {
  if (!session) return [];
  const body = await session.request("variables", { variablesReference: reference });
  return body.variables ?? [];
}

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
  await session.request("setBreakpoints", { source: { path }, breakpoints: lines.map((line) => ({ line })), lines });
}

const storageKey = () => `lumen.breakpoints:${workspace()}`;
function persist() {
  const data = Object.fromEntries(Object.entries(breakpoints).filter(([, l]) => l.length));
  localStorage.setItem(storageKey(), JSON.stringify(data));
}

function setLines(path: string, lines: number[], fromEditor = false) {
  if (lines.length) setBreakpoints(path, lines);
  else setBreakpoints(produce((b) => delete b[path]));
  persist();
  if (!fromEditor) eachView((v) => v.state.facet(docPath) === path && v.dispatch({ effects: setBreakpointLines.of(lines) }));
  void sendBreakpoints(path).catch(() => {});
}

export function toggleBreakpoint(path: string, line: number) {
  setLines(path, toggleLine(breakpoints[path] ?? [], line));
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
      setBreakpoints(reconcile(saved));
    }),
  ),
);

// ── Éditeur ─────────────────────────────────────────────────────────────────

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-breakpoint";
    el.title = "Point d'arrêt (clic pour retirer)";
    return el;
  }
}
const marker = new BreakpointMarker();
const setBreakpointLines = StateEffect.define<number[]>();

function buildMarkers(state: EditorState, lines: readonly number[]) {
  const doc = state.doc;
  return RangeSet.of(
    lines.filter((l) => l >= 1 && l <= doc.lines).map((l) => marker.range(doc.line(l).from)),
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

editorHooks.extensions.push(
  breakpointField,
  execLineField,
  gutter({
    class: "cm-breakpoint-gutter",
    markers: (v) => v.state.field(breakpointField),
    initialSpacer: () => marker,
    renderEmptyElements: true,
    domEventHandlers: {
      mousedown(view, line) {
        const path = view.state.facet(docPath);
        if (!path) return false;
        toggleBreakpoint(path, view.state.doc.lineAt(line.from).number);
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
