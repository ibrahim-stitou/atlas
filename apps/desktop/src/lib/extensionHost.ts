// Extensions avec code : leurs commandes dans la palette, exécutées par `atlas-ext-host` (composant
// WebAssembly isolé, hors du processus d'Atlas), leur activation (`activationEvents`), l'analyse des
// fichiers (`contributes.diagnostics`), les messages qu'elles affichent et leurs questions à Atlas
// (fichier affiché, sélection, paramètres). Chaque appel transmet le projet ouvert et les droits accordés.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { type AgentCheck, setAgentChecks } from "./agentChecks";
import type { Command } from "./commands";
import { type ContextProvider, setContextProviders } from "./contextProviders";
import { applyEditsTo, askChoice, type ExtensionDecoration, forgetExtension, openFileAt, pickFrom, runInTerminal, setDecorationsOf, setStatusOf, type TextEditJson } from "./extensionApi";
import { extensionSettings, extensionSettingValue } from "./extensionSettings";
import { type AccessEntry, describeAccess, describeProfile, type ExtensionProfile, sortProfiles, diagnosesLanguage, type ExtensionManifest, languageIdOf, providesFeature, projectRelative, shouldActivate, withAccess } from "./extensionsLogic";
import { fs } from "./ipc";
import { languageProviders, type LspDiagnostic, type ProviderCodeAction, type ProviderCompletion, type ProviderFeature, setTaskDiagnostics } from "./lsp";
import { notify, notifyError, notifyWarning } from "./notify";
import { settings } from "./settings";
import { openPick, promptText, showPanel as showBottomPanel } from "./ui";
import { activePath, editorHooks, fileText, reloadCleanTabs, withView, workspace } from "./workspace";

const [extensionCommands, setCommands] = createSignal<Command[]>([]);
export { extensionCommands };

/** Accès au réseau, aux programmes et aux secrets depuis le lancement d'Atlas, du plus récent au plus ancien. */
const [accessLog, setAccessLog] = createSignal<AccessEntry[]>([]);
export { accessLog };

/** Journal des accès dans la palette (lecture seule). */
export function showAccessLog() {
  const log = accessLog();
  const items = log.length
    ? log.map((e, i) => ({
        id: String(i),
        label: `${names.get(e.extension) ?? e.extension} · ${describeAccess(e)}`,
        detail: new Date(e.time).toLocaleTimeString(),
      }))
    : [{ id: "none", label: "Aucun accès au réseau, aux programmes ou aux secrets depuis le lancement d'Atlas" }];
  openPick({ placeholder: "Journal des accès des extensions (200 derniers)", items, onAccept: () => {} });
}

/** Profil des extensions avec code (temps, mémoire, appels lents) ; choisir une extension propose de la désactiver. */
export async function showProfile() {
  let list: ExtensionProfile[] = [];
  try {
    list = sortProfiles(await invoke<ExtensionProfile[]>("extension_host_profile"));
  } catch (e) {
    notifyError(`Profil des extensions : ${String(e)}`);
    return;
  }
  const items = list.length
    ? list.map((p) => ({ id: p.extension, ...describeProfile(p, names.get(p.extension) ?? p.extension) }))
    : [{ id: "", label: "Aucune extension avec code appelée depuis le lancement d'Atlas" }];
  openPick({
    placeholder: "Profil des extensions avec code (choisir une extension pour la désactiver)",
    items,
    onAccept: (id) => {
      if (id) proposeDisable(id, `${names.get(id) ?? id} : désactiver cette extension ?`);
    },
  });
}

const disableActions = (extension: string) => [
  { label: "Désactiver", run: () => void import("./extensions").then((m) => m.setEnabled(extension, false)) },
  { label: "Profil", run: () => void showProfile() },
];

function proposeDisable(extension: string, message: string) {
  notifyWarning(message, disableActions(extension));
}

/** Durée maximale d'un appel dans l'hôte (CALL_LIMIT, atlas-ext-host) : au-delà, il est interrompu. */
const CALL_LIMIT_MS = 5000;

/** Extensions déjà signalées lentes depuis le lancement (une alerte chacune). */
const warnedSlow = new Set<string>();

/** Arrêts de suite (durée, mémoire, plantage) au-delà desquels l'extension est désactivée. */
export const MAX_CRASHES = 3;

const names = new Map<string, string>();
/** Extensions actives avec code, par identifiant. */
const manifests = new Map<string, ExtensionManifest>();
/** Problèmes relevés par chaque extension : chemin → liste. */
const found = new Map<string, Record<string, LspDiagnostic[]>>();
const crashes = new Map<string, number>();
/** Extensions qui ont affiché un texte d'état ou des décorations. */
const shown = new Set<string>();
/** Extensions activées depuis le dernier chargement de la liste. */
const activated = new Set<string>();
let codeExtensions: ExtensionManifest[] = [];
/** Extension de fichier → langage, pour les langages apportés par les extensions. */
let languageIds: Record<string, string> = {};

/** Commandes des extensions actives ; `taken` : identifiants déjà pris (commandes d'Atlas). */
export function setExtensionCommands(active: ExtensionManifest[], taken: Set<string>) {
  const list: Command[] = [];
  const seen = new Set(taken);
  manifests.clear();
  for (const e of active) {
    names.set(e.id, e.displayName);
    if (!e.main) continue;
    manifests.set(e.id, e);
    const main = e.main;
    for (const c of e.commands) {
      if (seen.has(c.command)) continue;
      seen.add(c.command);
      list.push({ id: c.command, title: c.title, run: () => void runExtensionCommand(e.id, main, c.command) });
    }
  }
  setCommands(list);
  const providers: ContextProvider[] = [];
  for (const e of manifests.values()) {
    for (const p of e.contextProviders) {
      if (!providers.some((o) => o.name === p.name)) providers.push({ ...p, extension: e.id, extensionName: e.displayName, main: e.main as string });
    }
  }
  setContextProviders(providers);
  const checks: AgentCheck[] = [];
  for (const e of manifests.values()) {
    for (const c of e.agentChecks) {
      if (!checks.some((o) => o.id === c.id)) checks.push({ ...c, extension: e.id, extensionName: e.displayName, main: e.main as string });
    }
  }
  setAgentChecks(checks);
  setExtensionViews(
    [...manifests.values()].flatMap((e) => e.views.map((v) => ({ ...v, extension: e.id, extensionName: e.displayName }))),
  );
  setPanels((list) => list.filter((p) => manifests.has(p.extension)));
  // Problèmes, texte d'état et décorations des extensions retirées ou désactivées : effacés.
  for (const id of [...found.keys()]) if (!manifests.has(id)) clearFound(id);
  for (const id of [...shown]) {
    if (manifests.has(id)) continue;
    shown.delete(id);
    forgetExtension(id);
  }
}

/** Projet ouvert et droits accordés (parmi ceux que l'extension déclare). */
function context(extension: string) {
  const declared = manifests.get(extension)?.permissions ?? [];
  const granted = settings["extensions.granted"][extension] ?? [];
  return { root: workspace() ?? null, permissions: declared.filter((p) => granted.includes(p)) };
}

function clearFound(extension: string) {
  found.delete(extension);
  setTaskDiagnostics({}, `ext:${extension}`);
}

/** Une erreur de l'hôte qui signale un arrêt de l'extension (et non une erreur qu'elle renvoie). */
const isCrash = (e: unknown) => / interrompue : /.test(String(e));

/** Appel suivi : erreur affichée (sauf `quiet`, pour les appels à chaque frappe), et après
 * `MAX_CRASHES` arrêts de suite, extension désactivée. */
async function track<T>(extension: string, call: () => Promise<T>, quiet = false): Promise<T | undefined> {
  try {
    const result = await call();
    crashes.delete(extension);
    return result;
  } catch (e) {
    const name = names.get(extension) ?? extension;
    // Arrêt (durée, mémoire) : une seule notification, avec les actions de l'alerte « lente ».
    if (isCrash(e)) notifyError(`${name} : ${String(e)}`, disableActions(extension));
    else if (!quiet) notifyError(`${name} : ${String(e)}`);
    if (!isCrash(e)) return undefined;
    const n = (crashes.get(extension) ?? 0) + 1;
    crashes.set(extension, n);
    if (n >= MAX_CRASHES) {
      crashes.delete(extension);
      const { setEnabled } = await import("./extensions");
      await setEnabled(extension, false);
      notifyWarning(`${name} a été désactivée après ${MAX_CRASHES} arrêts de suite.`, [{ label: "Réactiver", run: () => void setEnabled(extension, true) }]);
    }
    return undefined;
  }
}

export function runExtensionCommand(extension: string, main: string, command: string, args: unknown = null) {
  return track(extension, () => invoke<unknown>("extension_run_command", { extension, main, command, args, context: context(extension) }));
}

function activate(e: ExtensionManifest) {
  if (!e.main || activated.has(e.id)) return;
  activated.add(e.id);
  void track(e.id, () => invoke("extension_activate", { extension: e.id, main: e.main, context: context(e.id) }));
}

/** Après le chargement de la liste : active les extensions dont un événement est déjà réalisé. */
export async function activateExtensions(active: ExtensionManifest[]) {
  codeExtensions = active.filter((e) => e.main && e.activationEvents.length);
  activated.clear();
  languageIds = Object.fromEntries(active.flatMap((e) => e.languages.flatMap((l) => l.extensions.map((x) => [x.replace(/^\./, "").toLowerCase(), l.id]))));
  if (!codeExtensions.length) return;
  const root = workspace();
  const rootNames = root && codeExtensions.some((e) => e.activationEvents.some((a) => a.kind === "workspaceContains")) ? (await fs.listDir(root).catch(() => [])).map((x) => x.name) : [];
  const path = activePath();
  const language = path ? languageIdOf(path, languageIds) : undefined;
  for (const e of codeExtensions) if (shouldActivate(e.activationEvents, { rootNames, language })) activate(e);
}

// Fichier ouvert : `onLanguage`.
createRoot(() =>
  createEffect(
    on(activePath, (path) => {
      if (!path || !codeExtensions.length) return;
      const language = languageIdOf(path, languageIds);
      for (const e of codeExtensions) if (!activated.has(e.id) && shouldActivate(e.activationEvents, { language })) activate(e);
    }),
  ),
);

/** Analyse `path` par les extensions qui relèvent les problèmes de son langage (droit `workspace:read`). */
async function diagnose(path: string) {
  const rel = projectRelative(workspace(), path);
  if (!rel) return;
  const language = languageIdOf(path, languageIds);
  const readers = [...manifests.values()].filter((e) => diagnosesLanguage(e.diagnostics, language) && context(e.id).permissions.includes("workspace:read"));
  if (!readers.length) return;
  const text = await fileText(path).catch(() => null);
  if (text === null) return;
  for (const e of readers) {
    const list = await track(e.id, () => invoke<LspDiagnostic[]>("extension_diagnose", { extension: e.id, main: e.main, context: context(e.id), file: rel, text }));
    if (!list || !manifests.has(e.id)) continue;
    const byPath = { ...found.get(e.id) };
    if (list.length) byPath[path] = list;
    else delete byPath[path];
    found.set(e.id, byPath);
    setTaskDiagnostics(byPath, `ext:${e.id}`);
  }
}

// Analyse à l'ouverture et à l'enregistrement. `activePath` change juste avant que l'éditeur affiche
// le nouveau document : l'analyse attend la fin de ce changement.
createRoot(() =>
  createEffect(
    on(activePath, (path) => {
      if (path && manifests.size) queueMicrotask(() => void diagnose(path));
    }),
  ),
);
editorHooks.saved.push((path) => {
  if (manifests.size) void diagnose(path);
});

// ── Fonctions de langage (`language-provider`) ─────────────────────────────

/** Nom de la fonction pour l'hôte (`complete`, `hover`, `codeActions`, `format`). */
const HOST_FEATURE: Record<ProviderFeature, string> = { completion: "complete", hover: "hover", codeActions: "codeActions", formatting: "format" };

/** Extensions qui fournissent `feature` pour ce fichier du projet. */
function providersOf(feature: ProviderFeature, path: string): ExtensionManifest[] {
  if (!projectRelative(workspace(), path)) return [];
  const language = languageIdOf(path, languageIds) ?? "plaintext";
  return [...manifests.values()].filter((e) => providesFeature(e, feature, language));
}

/** Appel d'une fonction exportée facultative (`language`, `treeChildren`, `panelMessage`). */
export function callExtension<T>(e: ExtensionManifest, method: string, params: Record<string, unknown>, quiet = true) {
  return track(e.id, () => invoke<T>("extension_call", { extension: e.id, main: e.main, context: context(e.id), method, params }), quiet);
}

function documentOf(path: string, text: string) {
  return { path: projectRelative(workspace(), path), language: languageIdOf(path, languageIds) ?? "plaintext", text };
}

async function each<T>(feature: ProviderFeature, path: string, params: Record<string, unknown>): Promise<{ e: ExtensionManifest; result: T }[]> {
  const list = providersOf(feature, path);
  const results = await Promise.all(list.map((e) => callExtension<T>(e, "language", { feature: HOST_FEATURE[feature], ...params })));
  return list.flatMap((e, i) => (results[i] === undefined || results[i] === null ? [] : [{ e, result: results[i] as T }]));
}

languageProviders.current = {
  provides: (feature, path) => providersOf(feature, path).length > 0,
  complete: async (path, text, at) => (await each<ProviderCompletion[]>("completion", path, { document: documentOf(path, text), at })).flatMap((r) => r.result),
  hover: async (path, text, at) => (await each<string>("hover", path, { document: documentOf(path, text), at })).map((r) => r.result),
  codeActions: async (path, text, range) =>
    (await each<Omit<ProviderCodeAction, "extension" | "extensionName">[]>("codeActions", path, { document: documentOf(path, text), range })).flatMap((r) =>
      r.result.map((a) => ({ ...a, extension: r.e.id, extensionName: r.e.displayName })),
    ),
  format: async (path, text) => {
    const e = providersOf("formatting", path)[0];
    if (!e) return null;
    return (await callExtension<{ range: any; newText: string }[]>(e, "language", { feature: "format", document: documentOf(path, text) }, false)) ?? null;
  },
  runCommand: (extension, command) => {
    const e = manifests.get(extension);
    if (e?.main && e.commands.some((c) => c.command === command)) void runExtensionCommand(extension, e.main, command);
  },
};

// ── Vues en arbre et panneaux (`view-provider`, `views`) ────────────────────

/** Vue en arbre d'une extension active (barre latérale « Vues des extensions »). */
export interface ExtensionView {
  extension: string;
  extensionName: string;
  id: string;
  name: string;
  container: string;
}

export interface TreeItem {
  id: string;
  label: string;
  description?: string | null;
  tooltip?: string | null;
  expandable: boolean;
  command?: string | null;
}

const [extensionViews, setExtensionViews] = createSignal<ExtensionView[]>([]);
/** Compteur de rafraîchissement par vue (`views.refresh`). */
const [viewVersions, setViewVersions] = createSignal<Record<string, number>>({});
export { extensionViews, viewVersions };

/** Éléments de la vue sous `parent` (racine si null). */
export async function treeChildren(view: ExtensionView, parent: string | null): Promise<TreeItem[]> {
  const e = manifests.get(view.extension);
  if (!e) return [];
  return (await callExtension<TreeItem[]>(e, "treeChildren", { view: view.id, parent }, false)) ?? [];
}

/** Clic sur un élément : la commande de l'extension, avec l'identifiant de l'élément pour argument. */
export function runTreeCommand(view: ExtensionView, item: TreeItem) {
  const e = manifests.get(view.extension);
  if (e?.main && item.command && e.commands.some((c) => c.command === item.command)) void runExtensionCommand(e.id, e.main, item.command, item.id);
}

/** Panneau d'une extension : page servie par le protocole `atlas-panel`, dans une iframe isolée. */
export interface ExtensionPanel {
  extension: string;
  id: string;
  title: string;
  /** Clé de la page (nouvelle à chaque affichage). */
  key: string;
}

const [extensionPanels, setPanels] = createSignal<ExtensionPanel[]>([]);
const [activePanel, setActivePanel] = createSignal<string | null>(null);
export { activePanel, extensionPanels, setActivePanel };

export const panelSlot = (p: { extension: string; id: string }) => `${p.extension}~${p.id}`;
const frames = new Map<string, HTMLIFrameElement>();

export function registerFrame(slot: string, frame: HTMLIFrameElement | null) {
  if (frame) frames.set(slot, frame);
  else frames.delete(slot);
}

export function closePanel(slot: string) {
  const rest = extensionPanels().filter((p) => panelSlot(p) !== slot);
  setPanels(rest);
  if (activePanel() === slot) setActivePanel(rest.length ? panelSlot(rest[rest.length - 1]) : null);
}

// Message d'une page (`atlas.postMessage`) : transmis à l'extension qui l'affiche.
window.addEventListener("message", (event) => {
  if (!event.data || event.data.atlasPanel !== true || typeof event.data.message !== "string") return;
  for (const p of extensionPanels()) {
    if (frames.get(panelSlot(p))?.contentWindow !== event.source) continue;
    const e = manifests.get(p.extension);
    if (e) void callExtension(e, "panelMessage", { panel: p.id, message: event.data.message.slice(0, 1 << 20) }, false);
    return;
  }
});

/** Oublie l'instance chargée (mise à jour, désinstallation) : la prochaine commande relit le paquet. */
export function unloadExtension(extension: string) {
  activated.delete(extension);
  clearFound(extension);
  invoke("extension_host_unload", { extension }).catch(() => {});
}

interface HostMessage {
  method: string;
  params: {
    extension: string;
    level?: "info" | "warning" | "error";
    message?: string;
    kind?: AccessEntry["kind"];
    target?: string;
    allowed?: boolean;
    label?: string;
    codeMs?: number;
    text?: string | null;
    tooltip?: string | null;
    path?: string;
    key?: string;
    decorations?: ExtensionDecoration[];
    view?: string;
    id?: string;
    title?: string;
  };
}

void listen<HostMessage>("ext-host://message", ({ payload }) => {
  // Fichier du projet écrit par une extension : les onglets non modifiés sont relus.
  if (payload.method === "fileWritten") {
    void reloadCleanTabs();
    return;
  }
  // Accès au réseau, à un programme ou aux secrets : noté, accordé ou refusé.
  if (payload.method === "access") {
    const { extension, kind, target, allowed } = payload.params;
    if (kind) setAccessLog((log) => withAccess(log, { time: Date.now(), extension, kind, target: target ?? "", allowed: !!allowed }));
    return;
  }
  // Appel lent (plus d'une seconde dans le code de l'extension) : désactivation proposée, une fois.
  if (payload.method === "slowCall") {
    const { extension, label, codeMs } = payload.params;
    // Appel coupé à la limite : l'erreur d'interruption le signale déjà, avec les mêmes actions.
    if ((codeMs ?? 0) >= CALL_LIMIT_MS) return;
    if (warnedSlow.has(extension)) return;
    warnedSlow.add(extension);
    const seconds = ((codeMs ?? 0) / 1000).toFixed(1).replace(".", ",");
    proposeDisable(extension, `${names.get(extension) ?? extension} ralentit Atlas : ${label ?? "un appel"} a pris ${seconds} s.`);
    return;
  }
  // Texte dans la barre d'état, décorations de l'éditeur (seulement pour une extension active).
  if (payload.method === "setStatus" || payload.method === "setDecorations") {
    const { extension } = payload.params;
    if (!manifests.has(extension)) return;
    shown.add(extension);
    if (payload.method === "setStatus") setStatusOf(extension, payload.params.text ?? null, payload.params.tooltip ?? null);
    else setDecorationsOf(extension, payload.params.path ?? "", payload.params.key ?? "", payload.params.decorations ?? []);
    return;
  }
  // Vues et panneaux.
  if (payload.method === "refreshView") {
    const slot = `${payload.params.extension}~${payload.params.view}`;
    setViewVersions((v) => ({ ...v, [slot]: (v[slot] ?? 0) + 1 }));
    return;
  }
  if (payload.method === "showPanel") {
    const { extension, id = "", title = "", key = "" } = payload.params;
    if (!manifests.has(extension) || !key) return;
    const panel = { extension, id, title: title || id, key };
    setPanels((list) => [...list.filter((p) => panelSlot(p) !== panelSlot(panel)), panel]);
    setActivePanel(panelSlot(panel));
    showBottomPanel("extPanel");
    return;
  }
  if (payload.method === "panelMessage") {
    frames.get(`${payload.params.extension}~${payload.params.id}`)?.contentWindow?.postMessage(payload.params.message ?? "", "*");
    return;
  }
  if (payload.method === "downloading") {
    notify("Téléchargement du moteur des extensions avec code (une seule fois par version d'Atlas)…", { kind: "info" });
    return;
  }
  if (payload.method !== "showMessage") return;
  const { extension, level, message } = payload.params;
  notify(`${names.get(extension) ?? extension} : ${message ?? ""}`, { kind: level ?? "info" });
});

interface HostRequest {
  id: string;
  method: string;
  params: {
    extension: string;
    text?: string;
    key?: string;
    message?: string;
    choices?: string[];
    placeholder?: string;
    items?: { id: string; label: string; detail?: string | null }[];
    prompt?: string;
    value?: string;
    path?: string;
    line?: number | null;
    edits?: TextEditJson[];
    name?: string;
    commandLine?: string;
    cwd?: string;
    label?: string;
  };
}

/** Réponse à une question d'une extension ; les droits sont vérifiés par l'hôte avant la question. */
async function answer({ method, params }: HostRequest): Promise<unknown> {
  const name = names.get(params.extension) ?? params.extension;
  switch (method) {
    case "window.ask":
      return askChoice(name, params.message ?? "", params.choices ?? []);
    case "window.quickPick":
      return pickFrom(`${name} : ${params.placeholder ?? ""}`, (params.items ?? []).map((i) => ({ id: i.id, label: i.label, detail: i.detail ?? undefined })));
    case "window.inputBox":
      return promptText(`${name} : ${params.prompt ?? ""}`, params.value ?? "");
    case "editor.activeDocument": {
      const path = activePath();
      const rel = path ? projectRelative(workspace(), path) : null;
      if (!path || !rel) return null;
      let text: string | null = null;
      withView((v) => (text = v.state.doc.toString()));
      if (text === null) return null;
      return { path: rel, language: languageIdOf(path, languageIds) ?? "plaintext", text };
    }
    case "editor.applyEdits":
      await applyEditsTo(params.path ?? "", params.edits ?? []);
      return null;
    case "editor.openFile":
      await openFileAt(params.path ?? "", params.line ?? null);
      return null;
    case "terminal.run":
      await runInTerminal(`${name} : ${params.name ?? ""}`, params.commandLine ?? "", params.cwd ?? workspace() ?? "");
      return null;
    case "terminal.tasks": {
      const root = workspace();
      if (!root) throw new Error("aucun projet ouvert");
      const { detectTasks } = await import("./tasks");
      return (await detectTasks(root)).map((t) => ({ label: t.label, source: t.source, group: t.group ?? null }));
    }
    case "terminal.runTask": {
      const root = workspace();
      if (!root) throw new Error("aucun projet ouvert");
      const { detectTasks, runTask } = await import("./tasks");
      const task = (await detectTasks(root)).find((t) => t.label === params.label);
      if (!task) throw new Error(`tâche inconnue : ${params.label ?? ""}`);
      void runTask(task);
      return null;
    }
    case "editor.activeFile": {
      const path = activePath();
      return path ? projectRelative(workspace(), path) : null;
    }
    case "editor.selection": {
      let text: string | null = null;
      withView((v) => {
        const { from, to } = v.state.selection.main;
        if (from < to) text = v.state.sliceDoc(from, to);
      });
      return text;
    }
    case "editor.replaceSelection": {
      let done = false;
      withView((v) => {
        v.dispatch(v.state.replaceSelection(params.text ?? ""));
        done = true;
      });
      if (!done) throw new Error("aucun fichier affiché");
      return null;
    }
    case "settings.get": {
      // Seulement les paramètres que l'extension déclare.
      const s = extensionSettings().find((x) => x.key === params.key && x.extension === params.extension);
      return s ? extensionSettingValue(s) : null;
    }
    default:
      throw new Error(`question inconnue : ${method}`);
  }
}

void listen<HostRequest>("ext-host://request", async ({ payload }) => {
  let result: unknown = null;
  let error: string | null = null;
  try {
    result = (await answer(payload)) ?? null;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  void invoke("extension_host_reply", { id: payload.id, result, error }).catch(() => {});
});
