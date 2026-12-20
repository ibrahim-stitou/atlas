// Claude Code en profondeur, via le protocole de contrôle de `claude -p --input-format stream-json` :
// - Atlas répond aux demandes d'autorisation (`can_use_tool`) ;
// - Atlas héberge le serveur MCP « atlas » (`mcp_message`) : éditeur, sélection, diagnostics ;
// - les fichiers modifiés par Claude gardent leur contenu d'origine, pour revue et annulation par bloc ;
// - contexte et coût de la session pour la barre d'état.
import { toolAllowedBy } from "./claudeTools";
import { createSignal } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { claude, fs, type StreamMessage } from "./ipc";
import { contextTokens, editTarget, proposedAfter, type Usage } from "./claudeLogic";
import {
  addUsage,
  contextWindowOf,
  crossed,
  monthSpend,
  parseHistory,
  percentOf,
  readModelUsage,
  readRateLimit,
  type ModelUsage,
  type Quota,
  type UsageRecord,
} from "./claudeUsage";
import { t } from "./i18n";
import { notifyError, notifyWarning } from "./notify";
import { settings } from "./settings";
import type { SlashCommand } from "./claudeLogic";
import { emptyTodos, onToolResult, onToolUse, type TodoState } from "./claudeTodos";
import { diagnostics } from "./lsp";
import { norm, relativeTo } from "./paths";
import { normalizeEol } from "./text";
import { docText, editorSnapshot, reloadCleanTabs, tabs, workspace } from "./workspace";

// ── Envoi ───────────────────────────────────────────────────────────────────

let nextRequest = 0;
const requestId = () => `atlas-${Date.now().toString(36)}-${nextRequest++}`;

const respond = (id: string, response: unknown) =>
  claude.control({ type: "control_response", response: { subtype: "success", request_id: id, response } }).catch(() => {});
const respondError = (id: string, error: string) =>
  claude.control({ type: "control_response", response: { subtype: "error", request_id: id, error } }).catch(() => {});

let initRequest = "";

/** À envoyer juste après le lancement : déclare le serveur MCP hébergé par Atlas. */
export function initializeSession(autoAcceptEdits: boolean) {
  setAutoAccept(autoAcceptEdits);
  setStats(null);
  initRequest = requestId();
  return claude.control({ type: "control_request", request_id: initRequest, request: { subtype: "initialize", sdkMcpServers: ["atlas"] } });
}

const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();

/** Requête de contrôle dont on attend la réponse (erreur si Claude Code n'est pas lancé). */
export function controlRequest<T = any>(request: Record<string, unknown>, timeoutMs = 15000): Promise<T> {
  const id = requestId();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Claude Code ne répond pas."));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => (clearTimeout(timer), resolve(v)),
      reject: (e) => (clearTimeout(timer), reject(e)),
    });
    claude.control({ type: "control_request", request_id: id, request }).catch((e) => {
      pending.delete(id);
      clearTimeout(timer);
      reject(new Error(String(e)));
    });
  });
}

// ── Serveurs MCP de la session ──────────────────────────────────────────────

export interface McpServer {
  name: string;
  /** connected, pending, failed, needs-auth, disabled… */
  status: string;
  scope?: string;
  transport?: string;
  error?: string;
  tools: number;
  version?: string;
}

export const [mcpSheetOpen, setMcpSheetOpen] = createSignal(false);

export async function mcpStatus(): Promise<McpServer[]> {
  const r = await controlRequest<{ mcpServers?: any[] }>({ subtype: "mcp_status" });
  return (r?.mcpServers ?? []).map((m) => ({
    name: String(m.name),
    status: String(m.status ?? "unknown"),
    scope: m.scope,
    transport: m.transport ?? m.config?.type,
    error: m.error,
    tools: Array.isArray(m.tools) ? m.tools.length : 0,
    version: m.serverInfo?.version,
  }));
}
export const mcpToggle = (serverName: string, enabled: boolean) => controlRequest({ subtype: "mcp_toggle", serverName, enabled }, 60000);
export const mcpReconnect = (serverName: string) => controlRequest({ subtype: "mcp_reconnect", serverName }, 60000);

/** Change le modèle de la conversation en cours, sans redémarrer Claude Code. */
export function setSessionModel(model: string) {
  return claude.control({ type: "control_request", request_id: requestId(), request: { subtype: "set_model", model } });
}

// ── Modèles proposés par Claude Code (réponse à `initialize`) ───────────────

export interface ModelInfo {
  value: string;
  displayName: string;
  description?: string;
  /** Modèle moins courant, rangé à part. */
  overflow?: boolean;
  supportsEffort?: boolean;
  supportedEffortLevels?: string[];
}

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const FALLBACK_MODELS: ModelInfo[] = [
  { value: "default", displayName: "Default", supportsEffort: true },
  { value: "opus", displayName: "Opus", supportsEffort: true },
  { value: "sonnet", displayName: "Sonnet", supportsEffort: true },
  { value: "haiku", displayName: "Haiku", supportsEffort: true },
];
const MODELS_KEY = "atlas.claude.models";

function readModels(raw: string | null): ModelInfo[] {
  try {
    const list = JSON.parse(raw ?? "");
    if (Array.isArray(list)) {
      const ok = list.filter((m) => m && typeof m.value === "string" && typeof m.displayName === "string");
      if (ok.length) return ok;
    }
  } catch {
    /* liste par défaut */
  }
  return FALLBACK_MODELS;
}

/** Dernière liste reçue (gardée d'une ouverture à l'autre pour proposer le choix avant le lancement). */
export const [models, setModels] = createSignal<ModelInfo[]>(readModels(localStorage.getItem(MODELS_KEY)));

// ── Commandes `/` et skills (réponse à `initialize`) ───────────────────────

const COMMANDS_KEY = "atlas.claude.commands";

function readCommands(raw: unknown): SlashCommand[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && typeof c.name === "string" && /^[\w:.-]+$/.test(c.name))
    .map((c) => ({
      name: c.name,
      description: typeof c.description === "string" ? c.description : "",
      argumentHint: typeof c.argumentHint === "string" && c.argumentHint ? c.argumentHint : undefined,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function storedCommands(): SlashCommand[] {
  try {
    return readCommands(JSON.parse(localStorage.getItem(COMMANDS_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

/** Commandes et skills proposés par Claude Code pour ce projet (dernière liste reçue). */
export const [slashCommands, setSlashCommands] = createSignal<SlashCommand[]>(storedCommands());

// ── Liste des tâches de Claude (TodoWrite, TaskCreate / TaskUpdate) ─────────

export const [todoState, setTodoState] = createSignal<TodoState>(emptyTodos());
export const todos = () => todoState().todos;
export const clearTodos = () => setTodoState(emptyTodos());

function observeTodos(m: any) {
  if (m.parent_tool_use_id != null || !Array.isArray(m.message?.content)) return;
  for (const block of m.message.content) {
    if (m.type === "assistant" && block?.type === "tool_use") setTodoState((s) => onToolUse(s, block.id, block.name, block.input));
    else if (m.type === "user" && block?.type === "tool_result")
      setTodoState((s) => onToolResult(s, block.tool_use_id, block.content, !!block.is_error));
  }
}

/** Interrompt le tour en cours (comme Échap dans le terminal), sans arrêter la conversation. */
export function interrupt() {
  return claude.control({ type: "control_request", request_id: requestId(), request: { subtype: "interrupt" } });
}

/** Le processus s'est arrêté : les demandes en attente n'ont plus de destinataire. */
export function sessionEnded() {
  setPermissions([]);
  for (const [id, w] of pending) {
    pending.delete(id);
    w.reject(new Error("Claude Code s'est arrêté."));
  }
}

// ── Autorisations ───────────────────────────────────────────────────────────

export interface PermissionRequest {
  id: string;
  tool: string;
  title: string;
  input: Record<string, any>;
  description?: string;
  suggestions?: unknown[];
  /** Fichier visé par un outil d'écriture. */
  path: string | null;
}

export const [permissions, setPermissions] = createStore<PermissionRequest[]>([]);
/** Mode « Accepter les modifications » : les écritures sont autorisées par Atlas, après sauvegarde de l'original. */
const [autoAccept, setAutoAccept] = createSignal(false);

async function onPermission(id: string, req: any) {
  const tool: string = req.tool_name ?? "?";
  const input: Record<string, any> = req.input ?? {};
  const path = editTarget(tool, input);
  if (tool === "AskUserQuestion") {
    return respond(id, { behavior: "deny", message: "Atlas n'affiche pas ce formulaire : posez plutôt la question dans votre réponse." });
  }
  // Outil MCP du plugin d'une extension, accordé sans demande à son installation.
  if (!path && toolAllowedBy(tool)) return respond(id, { behavior: "allow", updatedInput: input });
  if (path && autoAccept()) {
    await snapshot(path);
    return respond(id, { behavior: "allow", updatedInput: input });
  }
  setPermissions(
    produce((list) =>
      void list.push({
        id,
        tool,
        title: req.title ?? req.display_name ?? tool,
        input,
        description: req.description ?? req.decision_reason,
        suggestions: Array.isArray(req.permission_suggestions) && req.permission_suggestions.length ? req.permission_suggestions : undefined,
        path,
      }),
    ),
  );
}

/** Réponse de l'utilisateur ; « always » applique les règles proposées par Claude Code pour la session. */
export async function decide(id: string, decision: "allow" | "always" | "deny") {
  const req = permissions.find((p) => p.id === id);
  if (!req) return;
  setPermissions((list) => list.filter((p) => p.id !== id));
  if (decision === "deny") return respond(id, { behavior: "deny", message: "Refusé par l'utilisateur dans Atlas." });
  if (req.path) await snapshot(req.path);
  return respond(id, {
    behavior: "allow",
    updatedInput: req.input,
    ...(decision === "always" && req.suggestions ? { updatedPermissions: req.suggestions } : {}),
  });
}

/** Contenu actuel et contenu proposé par une demande d'écriture (pour l'aperçu en diff). */
export async function proposal(id: string): Promise<{ path: string; before: string; after: string } | null> {
  const req = permissions.find((p) => p.id === id);
  if (!req?.path) return null;
  const raw = await fs.readFile(req.path).catch(() => null);
  const before = raw === null ? null : normalizeEol(raw);
  const after = proposedAfter(req.tool, req.input, before);
  return after === null ? null : { path: req.path, before: before ?? "", after };
}

// ── Modifications de Claude ─────────────────────────────────────────────────

/** Contenu d'origine (tel que sur le disque, null = fichier créé) des fichiers modifiés par Claude. */
const originals = new Map<string, string | null>();
export const [claudeChanges, setClaudeChanges] = createStore<string[]>([]);

async function snapshot(path: string) {
  const key = norm(path);
  if (originals.has(key)) return;
  originals.set(key, await fs.readFile(path).catch(() => null));
  setClaudeChanges(produce((list) => void list.push(path)));
}

/** Contenu d'origine, `null` pour un fichier créé, `undefined` si Claude n'y a pas touché. */
export const originalOf = (path: string) => originals.get(norm(path));

/** Garde la version de Claude. */
export function keepChange(path: string) {
  originals.delete(norm(path));
  setClaudeChanges((list) => list.filter((p) => norm(p) !== norm(path)));
}

/** Rétablit le fichier d'origine (un fichier créé par Claude part à la corbeille). */
export async function revertChange(path: string) {
  const original = originalOf(path);
  if (original === undefined) return;
  if (original === null) await fs.trash(path);
  else await fs.writeFile(path, original);
  keepChange(path);
  await reloadCleanTabs();
}

export function forgetChanges() {
  originals.clear();
  setClaudeChanges([]);
}

// ── Statistiques ────────────────────────────────────────────────────────────

export interface SessionStats {
  model?: string;
  /** Tokens du contexte au dernier tour. */
  context: number;
  contextWindow: number;
  cost: number;
  /** Tokens et coût cumulés par modèle (sous-agents compris). */
  models: Record<string, ModelUsage>;
  sessionId?: string;
  cwd?: string;
  version?: string;
  permissionMode?: string;
  apiKeySource?: string;
  tools: string[];
  mcpServers: { name: string; status: string }[];
  turns: number;
  durationMs: number;
  apiMs: number;
  /** « compacting » pendant une compaction. */
  activity?: string;
}
export const [stats, setStats] = createSignal<SessionStats | null>(null);
/** Quota de l'abonnement : survit aux sessions (il est propre au compte). */
export const [quota, setQuota] = createSignal<Quota | null>(null);

const HISTORY_KEY = "atlas.claude.usage";
export const [usageHistory, setUsageHistory] = createSignal<UsageRecord[]>(parseHistory(localStorage.getItem(HISTORY_KEY)));

function recordUsage(delta: Record<string, ModelUsage>) {
  const before = monthSpend(usageHistory());
  const next = addUsage(usageHistory(), delta, workspace() ?? "?");
  setUsageHistory(next);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  const budget = settings["claude.monthlyBudget"];
  if (crossed(before, monthSpend(next), budget)) notifyWarning(t("Budget mensuel de Claude dépassé : {spent} $ sur {budget} $.", { spent: monthSpend(next).toFixed(2), budget }));
}

export function clearUsageHistory() {
  setUsageHistory([]);
  localStorage.removeItem(HISTORY_KEY);
}

const emptyStats = (): SessionStats => ({ context: 0, contextWindow: 200_000, cost: 0, models: {}, tools: [], mcpServers: [], turns: 0, durationMs: 0, apiMs: 0 });

/** Pourcentage du contexte utilisé. */
export const contextPercent = (s: SessionStats) => percentOf(s.context, s.contextWindow);

function setContext(context: number) {
  const prev = stats();
  const next = { ...(prev ?? emptyStats()), context };
  setStats(next);
  const threshold = settings["claude.contextAlert"];
  if (prev && crossed(contextPercent(prev), contextPercent(next), threshold))
    notifyWarning(t("Contexte de Claude rempli à {n} % : compactez la conversation pour continuer sereinement.", { n: contextPercent(next) }), [
      { label: t("Compacter"), run: () => requestSessionAction({ kind: "compact" }) },
    ]);
}

function observeQuota(info: unknown) {
  const next = readRateLimit(info);
  if (!next) return;
  const prev = quota();
  setQuota(next);
  const threshold = settings["claude.quotaAlert"];
  for (const [key, label] of [["fiveHour", "fenêtre de 5 h"], ["sevenDay", "semaine"]] as const) {
    const w = next[key];
    if (w && crossed(prev?.[key]?.percent ?? 0, w.percent, threshold))
      notifyWarning(t("Quota de Claude ({window}) utilisé à {n} %.", { window: t(label), n: w.percent }));
  }
  if (next.status === "rejected" && prev?.status !== "rejected") notifyError(t("Quota de Claude atteint : les requêtes sont refusées jusqu'à la réinitialisation."));
}

/** Suit les messages du flux : modèle, contexte, tokens et coût, quota, compaction. */
export function observe(m: StreamMessage) {
  const any = m as any;
  if (m.type === "assistant" || m.type === "user") observeTodos(any);
  if (m.type === "system" && m.subtype === "init") {
    setStats((s) => ({
      ...(s ?? emptyStats()),
      model: any.model,
      sessionId: any.session_id,
      cwd: any.cwd,
      version: any.claude_code_version,
      permissionMode: any.permissionMode,
      apiKeySource: any.apiKeySource,
      tools: Array.isArray(any.tools) ? any.tools : [],
      mcpServers: Array.isArray(any.mcp_servers) ? any.mcp_servers : [],
      contextWindow: contextWindowOf(any.model, s?.models ?? {}),
    }));
  } else if (m.type === "system" && m.subtype === "status") {
    setStats((s) => s && { ...s, activity: any.status ?? undefined });
  } else if (m.type === "system" && m.subtype === "compact_boundary") {
    const post = any.compact_metadata?.post_tokens;
    if (typeof post === "number") setContext(post);
  } else if (m.type === "rate_limit_event") {
    observeQuota(any.rate_limit_info);
  } else if (m.type === "assistant" && m.parent_tool_use_id == null && any.message?.usage) {
    const context = contextTokens(any.message.usage as Usage);
    if (context > 0) setContext(context);
  } else if (m.type === "result") {
    const models = readModelUsage(any.modelUsage);
    setStats((s) => {
      const base = s ?? emptyStats();
      return {
        ...base,
        cost: typeof m.total_cost_usd === "number" ? m.total_cost_usd : base.cost,
        models: Object.keys(models).length ? models : base.models,
        contextWindow: contextWindowOf(base.model, Object.keys(models).length ? models : base.models),
        turns: base.turns + (typeof any.num_turns === "number" ? any.num_turns : 0),
        durationMs: base.durationMs + num(any.duration_ms),
        apiMs: base.apiMs + num(any.duration_api_ms),
        activity: undefined,
      };
    });
    // Delta depuis le résultat précédent (une commande locale comme /compact peut en avoir un).
    recordUsage(readModelUsage(any.model_usage_since_last_result));
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// ── Actions sur la session (fiche Session, barre d'état, alertes) → panneau Claude ──

export type SessionAction = { kind: "compact"; instruction?: string } | { kind: "restart" } | { kind: "reset" } | { kind: "start" };
export const [sessionAction, setSessionAction] = createSignal<SessionAction | null>(null);
export const requestSessionAction = (action: SessionAction) => setSessionAction(action);
/** Fiche « Session » ouverte. */
export const [sessionSheetOpen, setSessionSheetOpen] = createSignal(false);

// ── Protocole de contrôle ───────────────────────────────────────────────────

/** Vrai si le message relève du protocole de contrôle (déjà traité ici). */
export function handleControl(m: any): boolean {
  if (m.type === "control_cancel_request") {
    setPermissions((list) => list.filter((p) => p.id !== m.request_id));
    return true;
  }
  if (m.type === "control_response") {
    const r = m.response ?? {};
    const waiting = pending.get(r.request_id);
    if (waiting) {
      pending.delete(r.request_id);
      if (r.subtype === "success") waiting.resolve(r.response);
      else waiting.reject(new Error(String(r.error ?? "erreur")));
    }
    if (r.request_id === initRequest && r.subtype === "success" && Array.isArray(r.response?.models)) {
      const list = readModels(JSON.stringify(r.response.models));
      setModels(list);
      localStorage.setItem(MODELS_KEY, JSON.stringify(list));
    }
    if (r.request_id === initRequest && r.subtype === "success" && Array.isArray(r.response?.commands)) {
      const list = readCommands(r.response.commands);
      setSlashCommands(list);
      localStorage.setItem(COMMANDS_KEY, JSON.stringify(list));
    }
    return true;
  }
  if (m.type !== "control_request") return false;
  const id: string = m.request_id;
  const req = m.request ?? {};
  if (req.subtype === "can_use_tool") void onPermission(id, req);
  else if (req.subtype === "mcp_message" && req.server_name === "atlas") void handleMcp(req.message).then((r) => respond(id, { mcp_response: r }));
  else void respondError(id, `Requête non prise en charge par Atlas : ${req.subtype}`);
  return true;
}

// ── Serveur MCP « atlas » ───────────────────────────────────────────────────

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };

const TOOLS = [
  {
    name: "get_editor_state",
    description:
      "État de l'éditeur Atlas de l'utilisateur : fichier affiché, curseur, texte sélectionné et onglets ouverts (dont ceux non enregistrés). À utiliser quand l'utilisateur parle de « ce fichier », « ici » ou « la sélection ».",
    inputSchema: { type: "object", properties: {} },
    annotations: READ_ONLY,
  },
  {
    name: "get_diagnostics",
    description:
      "Erreurs et avertissements des serveurs de langage (LSP) dans Atlas, pour un fichier ou pour tous les fichiers ouverts ou analysés. Lignes et colonnes à partir de 1.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Fichier (absolu ou relatif au projet). Omis : tous." } },
    },
    annotations: READ_ONLY,
  },
  {
    name: "read_editor_buffer",
    description:
      "Texte d'un fichier ouvert dans Atlas, y compris les modifications non enregistrées : le disque peut être en retard sur l'éditeur.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Fichier (absolu ou relatif au projet)." } },
      required: ["path"],
    },
    annotations: READ_ONLY,
  },
];

const relative = (path: string) => relativeTo(workspace(), path);

/** Onglet ouvert correspondant à un chemin absolu ou relatif au projet. */
function findTab(path: string) {
  const wanted = norm(path).toLowerCase();
  return tabs.find((t) => norm(t.path).toLowerCase() === wanted || relative(t.path).toLowerCase() === wanted);
}

const SEVERITY = ["erreur", "erreur", "avertissement", "information", "suggestion"];

function callTool(name: string, args: Record<string, any>): unknown {
  switch (name) {
    case "get_editor_state": {
      const snap = editorSnapshot();
      return {
        workspace: workspace(),
        activeFile: snap && { path: snap.path, relative: relative(snap.path), cursor: snap.cursor },
        selections: (snap?.selections ?? []).map((s) => ({ ...s, text: s.text.length > 20000 ? `${s.text.slice(0, 20000)}…` : s.text })),
        openTabs: tabs.map((t) => ({ path: t.path, unsaved: t.dirty })),
      };
    }
    case "get_diagnostics": {
      const filter = typeof args.path === "string" && args.path ? norm(args.path).toLowerCase() : null;
      const out: Record<string, unknown[]> = {};
      for (const [key, list] of Object.entries(diagnostics)) {
        if (!list.length) continue;
        if (filter && key.toLowerCase() !== filter && relative(key).toLowerCase() !== filter) continue;
        out[relative(key)] = list.slice(0, 200).map((d) => ({
          line: d.range.start.line + 1,
          column: d.range.start.character + 1,
          severity: SEVERITY[d.severity ?? 1],
          message: d.message,
          source: d.source,
        }));
      }
      return Object.keys(out).length ? out : "Aucun problème signalé.";
    }
    case "read_editor_buffer": {
      const tab = findTab(String(args.path ?? ""));
      if (!tab) throw new Error(`Fichier non ouvert dans Atlas : ${args.path}. Lisez-le sur le disque.`);
      return docText(tab.path) ?? "";
    }
    default:
      throw new Error(`Outil inconnu : ${name}`);
  }
}

async function handleMcp(msg: any): Promise<unknown> {
  // Notification JSON-RPC : réponse vide, comme le fait le SDK.
  if (msg?.id === undefined) return { jsonrpc: "2.0", id: 0, result: {} };
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "atlas", version: "0.1.0" },
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call":
      try {
        const out = callTool(msg.params?.name, msg.params?.arguments ?? {});
        return reply({ content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out, null, 2) }] });
      } catch (e) {
        return reply({ content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    default:
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Méthode inconnue : ${msg.method}` } };
  }
}
