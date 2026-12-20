// Outils MCP des plugins d'extensions que Claude appelle sans demander (droits `claude-tool:…` accordés).
import { createSignal } from "solid-js";
import { pluginToolAllowed } from "./extensionsLogic";

export interface PluginTools {
  /** Nom du plugin (`plugin.json`), qui préfixe ses outils dans Claude Code. */
  plugin: string;
  extensionName: string;
  /** `serveur` ou `serveur__outil`. */
  entries: string[];
}

export const [pluginTools, setPluginTools] = createSignal<PluginTools[]>([]);

/** Extension dont un droit couvre l'outil, ou null. */
export function toolAllowedBy(tool: string): string | null {
  return pluginTools().find((p) => pluginToolAllowed(tool, p.plugin, p.entries))?.extensionName ?? null;
}
