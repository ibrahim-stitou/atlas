// Extensions avec code : leurs commandes dans la palette, exécutées par `atlas-ext-host` (composant
// WebAssembly isolé, hors du processus d'Atlas), leur activation (`activationEvents`), l'analyse des
// fichiers (`contributes.diagnostics`), les messages qu'elles affichent et leurs questions à Atlas
// (fichier affiché, sélection, paramètres). Chaque appel transmet le projet ouvert et les droits accordés.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import type { Command } from "./commands";
import { extensionSettings, extensionSettingValue } from "./extensionSettings";
import { type AccessEntry, describeAccess, describeProfile, type ExtensionProfile, sortProfiles, diagnosesLanguage, type ExtensionManifest, languageIdOf, projectRelative, shouldActivate, withAccess } from "./extensionsLogic";
import { fs } from "./ipc";
import { type LspDiagnostic, setTaskDiagnostics } from "./lsp";
import { notify, notifyError, notifyWarning } from "./notify";
import { settings } from "./settings";
import { openPick } from "./ui";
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

function proposeDisable(extension: string, message: string) {
  notifyWarning(message, [
    { label: "Désactiver", run: () => void import("./extensions").then((m) => m.setEnabled(extension, false)) },
    { label: "Profil", run: () => void showProfile() },
  ]);
}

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
  // Problèmes des extensions retirées ou désactivées : effacés.
  for (const id of [...found.keys()]) if (!manifests.has(id)) clearFound(id);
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

async function track<T>(extension: string, call: () => Promise<T>): Promise<T | undefined> {
  try {
    const result = await call();
    crashes.delete(extension);
    return result;
  } catch (e) {
    const name = names.get(extension) ?? extension;
    notifyError(`${name} : ${String(e)}`);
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

/** Oublie l'instance chargée (mise à jour, désinstallation) : la prochaine commande relit le paquet. */
export function unloadExtension(extension: string) {
  activated.delete(extension);
  clearFound(extension);
  invoke("extension_host_unload", { extension }).catch(() => {});
}

interface HostMessage {
  method: string;
  params: { extension: string; level?: "info" | "warning" | "error"; message?: string; kind?: AccessEntry["kind"]; target?: string; allowed?: boolean; label?: string; codeMs?: number };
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
    if (warnedSlow.has(extension)) return;
    warnedSlow.add(extension);
    const seconds = ((codeMs ?? 0) / 1000).toFixed(1).replace(".", ",");
    proposeDisable(extension, `${names.get(extension) ?? extension} ralentit Atlas : ${label ?? "un appel"} a pris ${seconds} s.`);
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
  params: { extension: string; text?: string; key?: string };
}

/** Réponse à une question d'une extension ; les droits sont vérifiés par l'hôte avant la question. */
function answer({ method, params }: HostRequest): unknown {
  switch (method) {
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

void listen<HostRequest>("ext-host://request", ({ payload }) => {
  let result: unknown = null;
  let error: string | null = null;
  try {
    result = answer(payload) ?? null;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  void invoke("extension_host_reply", { id: payload.id, result, error }).catch(() => {});
});
