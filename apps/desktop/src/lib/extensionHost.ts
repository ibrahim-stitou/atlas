// Extensions avec code : leurs commandes dans la palette, exécutées par `atlas-ext-host` (composant
// WebAssembly isolé, hors du processus d'Atlas), leur activation (`activationEvents`), et les
// messages qu'elles affichent.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import type { Command } from "./commands";
import { type ExtensionManifest, languageIdOf, shouldActivate } from "./extensionsLogic";
import { fs } from "./ipc";
import { notify, notifyError, notifyWarning } from "./notify";
import { activePath, workspace } from "./workspace";

const [extensionCommands, setCommands] = createSignal<Command[]>([]);
export { extensionCommands };

/** Arrêts de suite (durée, mémoire, plantage) au-delà desquels l'extension est désactivée. */
export const MAX_CRASHES = 3;

const names = new Map<string, string>();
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
  for (const e of active) {
    names.set(e.id, e.displayName);
    if (!e.main) continue;
    const main = e.main;
    for (const c of e.commands) {
      if (seen.has(c.command)) continue;
      seen.add(c.command);
      list.push({ id: c.command, title: c.title, run: () => void runExtensionCommand(e.id, main, c.command) });
    }
  }
  setCommands(list);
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
  return track(extension, () => invoke<unknown>("extension_run_command", { extension, main, command, args }));
}

function activate(e: ExtensionManifest) {
  if (!e.main || activated.has(e.id)) return;
  activated.add(e.id);
  void track(e.id, () => invoke("extension_activate", { extension: e.id, main: e.main }));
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

/** Oublie l'instance chargée (mise à jour, désinstallation) : la prochaine commande relit le paquet. */
export function unloadExtension(extension: string) {
  activated.delete(extension);
  invoke("extension_host_unload", { extension }).catch(() => {});
}

interface HostMessage {
  method: string;
  params: { extension: string; level?: "info" | "warning" | "error"; message?: string };
}

void listen<HostMessage>("ext-host://message", ({ payload }) => {
  if (payload.method === "downloading") {
    notify("Téléchargement du moteur des extensions avec code (une seule fois par version d'Atlas)…", { kind: "info" });
    return;
  }
  if (payload.method !== "showMessage") return;
  const { extension, level, message } = payload.params;
  notify(`${names.get(extension) ?? extension} : ${message ?? ""}`, { kind: level ?? "info" });
});
