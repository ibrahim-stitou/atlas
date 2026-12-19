// Extensions avec code : leurs commandes dans la palette, exécutées par `atlas-ext-host` (composant
// WebAssembly isolé, hors du processus d'Atlas), et les messages qu'elles affichent.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createSignal } from "solid-js";
import type { Command } from "./commands";
import type { ExtensionManifest } from "./extensionsLogic";
import { notify, notifyError } from "./notify";

const [extensionCommands, setCommands] = createSignal<Command[]>([]);
export { extensionCommands };

const names = new Map<string, string>();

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

export async function runExtensionCommand(extension: string, main: string, command: string, args: unknown = null) {
  try {
    return await invoke<unknown>("extension_run_command", { extension, main, command, args });
  } catch (e) {
    notifyError(`${names.get(extension) ?? extension} : ${String(e)}`);
    return undefined;
  }
}

/** Oublie l'instance chargée (mise à jour, désinstallation) : la prochaine commande relit le paquet. */
export function unloadExtension(extension: string) {
  invoke("extension_host_unload", { extension }).catch(() => {});
}

interface HostMessage {
  method: string;
  params: { extension: string; level?: "info" | "warning" | "error"; message?: string };
}

void listen<HostMessage>("ext-host://message", ({ payload }) => {
  if (payload.method !== "showMessage") return;
  const { extension, level, message } = payload.params;
  notify(`${names.get(extension) ?? extension} : ${message ?? ""}`, { kind: level ?? "info" });
});
