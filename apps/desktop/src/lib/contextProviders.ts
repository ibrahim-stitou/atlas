// Fournisseurs de contexte des extensions : mentions `@nom` du panneau Claude remplies par un composant.
import { createSignal } from "solid-js";
import { type ContextBlock } from "./claudeLogic";
import { type ContextProviderContribution, providedContext } from "./extensionsLogic";

export interface ContextProvider extends ContextProviderContribution {
  extension: string;
  extensionName: string;
  main: string;
}

/** Fournisseurs des extensions actives, un seul par nom (la première extension l'emporte). */
export const [contextProviders, setContextProviders] = createSignal<ContextProvider[]>([]);

/** Au-delà, la mention est envoyée sans son contexte. */
const PROVIDER_TIMEOUT_MS = 30_000;

/**
 * Contexte d'un fournisseur pour `@nom:query` ; une chaîne explique l'absence de contexte.
 * Les erreurs du composant sont déjà signalées par l'hôte.
 */
export async function provide(p: ContextProvider, query: string): Promise<ContextBlock | string> {
  const { runExtensionCommand } = await import("./extensionHost");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = Symbol("late");
  const timeout = new Promise<typeof late>((resolve) => (timer = setTimeout(() => resolve(late), PROVIDER_TIMEOUT_MS)));
  const value = await Promise.race([runExtensionCommand(p.extension, p.main, p.command, query), timeout]);
  clearTimeout(timer);
  if (value === late) return "pas de réponse en 30 s";
  if (value === undefined) return "erreur de l'extension";
  const mention = `@${p.name}${query ? `:${query}` : ""}`;
  const block = providedContext(value, mention, p.extensionName);
  return block === null ? "rien à joindre" : (block ?? "réponse illisible");
}
