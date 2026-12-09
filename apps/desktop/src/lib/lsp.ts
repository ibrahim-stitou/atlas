// Client LSP : un serveur de langage par langage et par workspace, branché sur CodeMirror
// (complétion, diagnostics, survol, aller à la définition, formatage).
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import { EditorState, type Text } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, ViewPlugin } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { extensionOf } from "./languages";
import { norm } from "./paths";
import { fromUri, toUri } from "./uri";
import { activePath, docPath, editorHooks, openFile, setError, withView, workspace } from "./workspace";

interface ServerSpec {
  name: string;
  commands: string[];
  args: string[];
  /** Extension de fichier → identifiant de langage LSP. */
  languages: Record<string, string>;
  install: string;
}

const SERVERS: ServerSpec[] = [
  {
    name: "TypeScript",
    commands: ["typescript-language-server"],
    args: ["--stdio"],
    languages: { ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescriptreact", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascriptreact" },
    install: "npm i -g typescript-language-server typescript",
  },
  { name: "rust-analyzer", commands: ["rust-analyzer"], args: [], languages: { rs: "rust" }, install: "rustup component add rust-analyzer" },
  { name: "Pyright", commands: ["pyright-langserver", "basedpyright-langserver"], args: ["--stdio"], languages: { py: "python", pyi: "python" }, install: "npm i -g pyright" },
  { name: "gopls", commands: ["gopls"], args: [], languages: { go: "go" }, install: "go install golang.org/x/tools/gopls@latest" },
  {
    name: "clangd",
    commands: ["clangd"],
    args: [],
    languages: { c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp" },
    install: "winget install LLVM.LLVM (ou le paquet clangd de votre système)",
  },
  { name: "Intelephense", commands: ["intelephense"], args: ["--stdio"], languages: { php: "php" }, install: "npm i -g intelephense" },
  { name: "CSS", commands: ["vscode-css-language-server"], args: ["--stdio"], languages: { css: "css", scss: "scss", less: "less" }, install: "npm i -g vscode-langservers-extracted" },
  { name: "HTML", commands: ["vscode-html-language-server"], args: ["--stdio"], languages: { html: "html", htm: "html" }, install: "npm i -g vscode-langservers-extracted" },
  { name: "JSON", commands: ["vscode-json-language-server"], args: ["--stdio"], languages: { json: "json", jsonc: "jsonc" }, install: "npm i -g vscode-langservers-extracted" },
];

const specFor = (path: string) => SERVERS.find((s) => extensionOf(path) in s.languages);

// ── Positions ───────────────────────────────────────────────────────────────

interface Position {
  line: number;
  character: number;
}
interface Range {
  start: Position;
  end: Position;
}

const toPosition = (doc: Text, offset: number): Position => {
  const line = doc.lineAt(offset);
  return { line: line.number - 1, character: offset - line.from };
};

const toOffset = (doc: Text, pos: Position) => {
  if (pos.line >= doc.lines) return doc.length;
  const line = doc.line(pos.line + 1);
  return Math.min(line.from + pos.character, line.to);
};

// ── Connexions ──────────────────────────────────────────────────────────────

type Status = "starting" | "ready" | "missing" | "stopped";

/** État par serveur (nom), pour la barre d'état. */
export const [lspStatus, setLspStatus] = createStore<Record<string, Status>>({});

class Client {
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: unknown) => void }>();
  capabilities: any = {};
  readonly opened = new Map<string, number>(); // uri → version
  ready: Promise<void>;

  constructor(
    readonly id: number,
    readonly spec: ServerSpec,
    root: string,
  ) {
    this.ready = this.initialize(root);
  }

  private async initialize(root: string) {
    const result = await this.request("initialize", {
      processId: null,
      clientInfo: { name: "Lumen" },
      rootUri: toUri(root),
      workspaceFolders: [{ uri: toUri(root), name: root.split(/[\\/]/).pop() }],
      capabilities: {
        general: { positionEncodings: ["utf-16"] },
        textDocument: {
          synchronization: { didSave: true },
          completion: { completionItem: { snippetSupport: false, documentationFormat: ["markdown", "plaintext"] } },
          hover: { contentFormat: ["markdown", "plaintext"] },
          definition: { linkSupport: true },
          formatting: {},
          publishDiagnostics: { relatedInformation: false },
        },
        workspace: { configuration: true, workspaceFolders: true },
        window: { workDoneProgress: false },
      },
    });
    this.capabilities = result?.capabilities ?? {};
    this.notify("initialized", {});
  }

  request(method: string, params: unknown): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params }).catch((e) => {
        this.pending.delete(id);
        reject(e);
      });
    });
  }

  notify(method: string, params: unknown) {
    void this.send({ jsonrpc: "2.0", method, params }).catch(() => {});
  }

  private send(message: object) {
    return invoke<void>("lsp_send", { id: this.id, message: JSON.stringify(message) });
  }

  receive(msg: any) {
    if (msg.method === undefined) {
      const waiter = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) waiter?.reject(new Error(msg.error.message));
      else waiter?.resolve(msg.result);
      return;
    }
    if (msg.id !== undefined) {
      // Requête du serveur : réponses minimales et neutres.
      const result = msg.method === "workspace/configuration" ? (msg.params?.items ?? []).map(() => null) : null;
      void this.send({ jsonrpc: "2.0", id: msg.id, result }).catch(() => {});
      return;
    }
    if (msg.method === "textDocument/publishDiagnostics") receiveDiagnostics(msg.params.uri, msg.params.diagnostics ?? []);
  }

  stop() {
    for (const w of this.pending.values()) w.reject(new Error("serveur arrêté"));
    this.pending.clear();
    void this.request("shutdown", null)
      .catch(() => {})
      .finally(() => {
        this.notify("exit", null);
        setTimeout(() => void invoke("lsp_stop", { id: this.id }), 500);
      });
  }
}

const clients = new Map<string, Promise<Client | null>>();
const byId = new Map<number, Client>();

void listen<{ id: number; message: string }>("lsp://message", (e) => {
  try {
    byId.get(e.payload.id)?.receive(JSON.parse(e.payload.message));
  } catch {
    /* message illisible : ignoré */
  }
});
void listen<number>("lsp://exit", (e) => {
  const client = byId.get(e.payload);
  if (!client) return;
  byId.delete(e.payload);
  clients.delete(client.spec.name);
  setLspStatus(client.spec.name, "stopped");
});

function clientFor(spec: ServerSpec): Promise<Client | null> {
  const root = workspace();
  if (!root) return Promise.resolve(null);
  let client = clients.get(spec.name);
  if (!client) {
    setLspStatus(spec.name, "starting");
    client = (async () => {
      const command = await invoke<string | null>("lsp_find", { names: spec.commands });
      if (!command) {
        setLspStatus(spec.name, "missing");
        return null;
      }
      const id = await invoke<number>("lsp_start", { command, args: spec.args, root });
      const c = new Client(id, spec, root);
      byId.set(id, c);
      await c.ready;
      setLspStatus(spec.name, "ready");
      return c;
    })().catch((e) => {
      setLspStatus(spec.name, "stopped");
      setError(`${spec.name} : ${e}`);
      return null;
    });
    clients.set(spec.name, client);
  }
  return client;
}

function stopAll() {
  for (const c of byId.values()) c.stop();
  byId.clear();
  clients.clear();
  setLspStatus(reconcile({}));
  setDiagnosticsStore(reconcile({}));
}

createRoot(() => createEffect(on(workspace, stopAll, { defer: true })));
window.addEventListener("beforeunload", stopAll);

// ── Synchronisation des documents ───────────────────────────────────────────

const pendingChanges = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();

async function didOpen(path: string, text: string) {
  const spec = specFor(path);
  const client = spec && (await clientFor(spec));
  if (!client) return null;
  const uri = toUri(path);
  if (!client.opened.has(uri)) {
    client.opened.set(uri, 1);
    client.notify("textDocument/didOpen", {
      textDocument: { uri, languageId: spec.languages[extensionOf(path)], version: 1, text },
    });
  }
  return client;
}

function scheduleChange(path: string, text: () => string) {
  clearTimeout(pendingChanges.get(path)?.timer);
  const send = async () => {
    pendingChanges.delete(path);
    const spec = specFor(path);
    const client = spec && (await clients.get(spec.name));
    const uri = toUri(path);
    const version = client?.opened.get(uri);
    if (!client || version === undefined) return;
    client.opened.set(uri, version + 1);
    client.notify("textDocument/didChange", { textDocument: { uri, version: version + 1 }, contentChanges: [{ text: text() }] });
  };
  pendingChanges.set(path, { timer: setTimeout(send, 200), send });
}

/** Envoie tout de suite une modification en attente (avant une requête). */
function flush(path: string) {
  const p = pendingChanges.get(path);
  if (!p) return;
  clearTimeout(p.timer);
  p.send();
}

editorHooks.saved.push((path, text) => {
  flush(path);
  const spec = specFor(path);
  void clients.get(spec?.name ?? "")?.then((c) => c?.opened.has(toUri(path)) && c.notify("textDocument/didSave", { textDocument: { uri: toUri(path) }, text }));
});

editorHooks.closed.push((path) => {
  pendingChanges.delete(path);
  const spec = specFor(path);
  void clients.get(spec?.name ?? "")?.then((c) => {
    const uri = toUri(path);
    if (c?.opened.delete(uri)) c.notify("textDocument/didClose", { textDocument: { uri } });
  });
});

/** Client prêt pour le document de la vue, modifications envoyées. */
async function readyClient(view: EditorView) {
  const path = view.state.facet(docPath);
  if (!path) return null;
  const client = await didOpen(path, view.state.doc.toString());
  flush(path);
  return client ? { client, uri: toUri(path) } : null;
}

// ── Diagnostics ─────────────────────────────────────────────────────────────

interface LspDiagnostic {
  range: Range;
  severity?: number;
  message: string;
  source?: string;
  code?: string | number;
}

/** Diagnostics par chemin normalisé. */
export const [diagnostics, setDiagnosticsStore] = createStore<Record<string, LspDiagnostic[]>>({});

export const [problemCounts, setProblemCounts] = createSignal({ errors: 0, warnings: 0 });

function receiveDiagnostics(uri: string, list: LspDiagnostic[]) {
  const key = norm(fromUri(uri));
  setDiagnosticsStore(key, reconcile(list));
  let errors = 0;
  let warnings = 0;
  for (const items of Object.values(diagnostics))
    for (const d of items) {
      if ((d.severity ?? 1) === 1) errors++;
      else if (d.severity === 2) warnings++;
    }
  setProblemCounts({ errors, warnings });
  const path = activePath();
  if (path && norm(path) === key) withView(applyDiagnostics);
}

const SEVERITY = ["error", "error", "warning", "info", "hint"] as const;

function applyDiagnostics(view: EditorView) {
  const path = view.state.facet(docPath);
  if (!path) return;
  const doc = view.state.doc;
  const list: Diagnostic[] = (diagnostics[norm(path)] ?? []).map((d) => {
    const from = toOffset(doc, d.range.start);
    return {
      from,
      to: Math.max(from, toOffset(doc, d.range.end)),
      severity: SEVERITY[d.severity ?? 1] ?? "error",
      message: d.message,
      source: [d.source, d.code].filter((x) => x !== undefined && x !== "").join(" ") || undefined,
    };
  });
  view.dispatch(setDiagnostics(view.state, list));
}

// ── Complétion ──────────────────────────────────────────────────────────────

const KINDS: Record<number, string> = {
  2: "method", 3: "function", 4: "function", 5: "property", 6: "variable", 7: "class", 8: "interface",
  9: "namespace", 10: "property", 12: "constant", 13: "enum", 14: "keyword", 15: "text", 20: "enum",
  21: "constant", 22: "type", 25: "type",
};

const docText = (doc: any): string | undefined => (typeof doc === "string" ? doc : doc?.value) || undefined;

async function completion(ctx: CompletionContext): Promise<CompletionResult | null> {
  const view = (ctx as { view?: EditorView }).view;
  if (!view) return null;
  const word = ctx.matchBefore(/[\w$]*/);
  const before = ctx.state.sliceDoc(ctx.pos - 1, ctx.pos);
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.completionProvider) return null;
  const triggers: string[] = ready.client.capabilities.completionProvider.triggerCharacters ?? [];
  const triggered = triggers.includes(before);
  if (!ctx.explicit && !triggered && (!word || word.from === word.to)) return null;
  const result = await ready.client
    .request("textDocument/completion", {
      textDocument: { uri: ready.uri },
      position: toPosition(ctx.state.doc, ctx.pos),
      context: triggered ? { triggerKind: 2, triggerCharacter: before } : { triggerKind: 1 },
    })
    .catch(() => null);
  if (!result || ctx.aborted) return null;
  const items: any[] = (Array.isArray(result) ? result : (result.items ?? [])).slice(0, 1000);
  items.sort((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label));
  return {
    from: word?.from ?? ctx.pos,
    options: items.map((item, i) => ({
      label: item.label,
      detail: item.detail ?? item.labelDetails?.description,
      info: docText(item.documentation),
      type: KINDS[item.kind],
      apply: item.textEdit?.newText ?? item.insertText ?? item.label,
      boost: 99 - Math.floor((i * 198) / Math.max(items.length, 1)),
    })),
    validFor: /^[\w$]*$/,
  };
}

// ── Survol ──────────────────────────────────────────────────────────────────

function hoverText(contents: any): string {
  if (!contents) return "";
  if (Array.isArray(contents)) return contents.map(hoverText).filter(Boolean).join("\n\n");
  if (typeof contents === "string") return contents;
  return contents.kind === "markdown" || contents.language === undefined ? contents.value : "```\n" + contents.value + "\n```";
}

/** Markdown minimal : blocs de code en <pre>, le reste en paragraphes. */
function renderMarkdown(md: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "cm-lsp-hover";
  md.split(/```[\w-]*\n?/).forEach((part, i) => {
    const text = part.trim();
    if (!text) return;
    const el = document.createElement(i % 2 ? "pre" : "p");
    el.textContent = i % 2 ? text : text.replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1");
    root.append(el);
  });
  return root;
}

const hover = hoverTooltip(
  async (view, pos) => {
    const ready = await readyClient(view);
    if (!ready?.client.capabilities.hoverProvider) return null;
    const result = await ready.client
      .request("textDocument/hover", { textDocument: { uri: ready.uri }, position: toPosition(view.state.doc, pos) })
      .catch(() => null);
    const text = hoverText(result?.contents).trim();
    if (!text) return null;
    const range = result.range as Range | undefined;
    return {
      pos: range ? toOffset(view.state.doc, range.start) : pos,
      end: range ? toOffset(view.state.doc, range.end) : pos,
      above: true,
      create: () => ({ dom: renderMarkdown(text) }),
    };
  },
  { hoverTime: 350 },
);

// ── Définition, formatage ───────────────────────────────────────────────────

async function definitionAt(view: EditorView, pos: number) {
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.definitionProvider) return;
  const result = await ready.client
    .request("textDocument/definition", { textDocument: { uri: ready.uri }, position: toPosition(view.state.doc, pos) })
    .catch(() => null);
  const first = Array.isArray(result) ? result[0] : result;
  if (!first) return setError("Aucune définition trouvée.");
  const uri: string = first.targetUri ?? first.uri;
  const range: Range = first.targetSelectionRange ?? first.range;
  await openFile(fromUri(uri), { line: range.start.line + 1, column: range.start.character });
}

export function goToDefinition(): boolean {
  withView((view) => void definitionAt(view, view.state.selection.main.head));
  return true;
}

export function formatDocument(): boolean {
  withView(async (view) => {
    const ready = await readyClient(view);
    if (!ready) return setError("Aucun serveur de langage pour ce fichier.");
    if (!ready.client.capabilities.documentFormattingProvider) return setError(`${ready.client.spec.name} ne sait pas formater.`);
    const tabSize = view.state.facet(EditorState.tabSize);
    const edits: { range: Range; newText: string }[] | null = await ready.client
      .request("textDocument/formatting", { textDocument: { uri: ready.uri }, options: { tabSize, insertSpaces: true } })
      .catch((e) => (setError(String(e)), null));
    if (!edits?.length) return;
    const doc = view.state.doc;
    view.dispatch({
      changes: edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText.replace(/\r\n?/g, "\n") })),
      userEvent: "format",
    });
  });
  return true;
}

/** Nom du serveur et état pour le fichier, ou null s'il n'y en a pas au catalogue. */
export function serverInfo(path: string) {
  const spec = specFor(path);
  return spec ? { name: spec.name, status: lspStatus[spec.name] as Status | undefined, install: spec.install } : null;
}

// ── Extension CodeMirror ────────────────────────────────────────────────────

editorHooks.extensions.push(
  ViewPlugin.define((view) => {
    const path = view.state.facet(docPath);
    if (path && specFor(path)) {
      void didOpen(path, view.state.doc.toString()).then(() => setTimeout(() => applyDiagnostics(view)));
    }
    return {
      update(u) {
        if (u.docChanged && path) scheduleChange(path, () => u.view.state.doc.toString());
      },
    };
  }),
  EditorState.languageData.of(() => [{ autocomplete: completion }]),
  hover,
  keymap.of([
    { key: "F12", run: goToDefinition },
    { key: "Shift-Alt-f", run: formatDocument },
  ]),
  EditorView.domEventHandlers({
    mousedown(e, view) {
      if (!(e.ctrlKey || e.metaKey) || e.button !== 0 || e.altKey || e.shiftKey) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return false;
      e.preventDefault();
      void definitionAt(view, pos);
      return true;
    },
  }),
);
