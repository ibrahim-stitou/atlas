// Complétion des clés de configuration Spring Boot, d'après les métadonnées des jar du projet.
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { invoke } from "@tauri-apps/api/core";
import { isSpringConfig, propertiesKey, type SpringProperty, yamlChildren, yamlContext } from "./springLogic";
import { toUri } from "./uri";

/** Classpath du projet demandé au serveur Java (fourni par lsp.ts, sans dépendance circulaire). */
export const springHooks = { classpath: null as null | ((fileUri: string) => Promise<string[] | null>) };

const cache = new Map<string, Promise<SpringProperty[]>>();

function propertiesFor(path: string): Promise<SpringProperty[]> {
  // Un module par dossier contenant src/ : le classpath peut différer d'un module à l'autre.
  const module = path.replace(/[\\/]src[\\/].*$/, "");
  let p = cache.get(module);
  if (!p) {
    p = (async () => {
      const jars = (await springHooks.classpath?.(toUri(path)).catch(() => null)) ?? null;
      if (!jars) throw new Error("classpath indisponible");
      return invoke<SpringProperty[]>("spring_properties", { jars });
    })();
    // Échec (serveur Java pas prêt) : nouvel essai à la prochaine complétion.
    p.catch(() => cache.delete(module));
    cache.set(module, p);
  }
  return p;
}

const info = (p: SpringProperty) =>
  [p.type?.replace(/^java\.(lang|util)\./, ""), p.default !== undefined ? `défaut : ${p.default}` : "", p.description ?? ""].filter(Boolean).join("\n");

export async function springCompletion(ctx: CompletionContext, path: string): Promise<CompletionResult | null> {
  if (!isSpringConfig(path)) return null;
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = line.text.slice(0, ctx.pos - line.from);
  const yaml = /\.ya?ml$/i.test(path);
  if (!yaml) {
    const key = propertiesKey(before);
    if (key === null || (!key && !ctx.explicit)) return null;
    const props = await propertiesFor(path).catch(() => null);
    if (!props) return null;
    const options: Completion[] = props.map((p) => ({
      label: p.name,
      apply: `${p.name}=`,
      detail: p.deprecated ? "obsolète" : p.type?.split(".").pop(),
      info: info(p) || undefined,
      boost: p.deprecated ? -10 : 0,
      type: "property",
    }));
    return { from: ctx.pos - key.length, options, validFor: /^[\w.\-[\]]*$/ };
  }
  const lines = ctx.state.doc.toString().split(/\r?\n/);
  const c = yamlContext(lines, line.number - 1, before);
  if (!c || (!c.prefix && !ctx.explicit && !before.endsWith("."))) return null;
  const props = await propertiesFor(path).catch(() => null);
  if (!props) return null;
  const indent = (before.match(/^\s*/)?.[0] ?? "") + "  ";
  const options: Completion[] = yamlChildren(props, c.parent).map(([seg, p]) => ({
    label: seg,
    apply: p ? `${seg}: ` : `${seg}:\n${indent}`,
    detail: p ? (p.deprecated ? "obsolète" : p.type?.split(".").pop()) : "…",
    info: p ? info(p) || undefined : undefined,
    type: p ? "property" : "namespace",
  }));
  return { from: ctx.pos - c.prefix.length, options, validFor: /^[\w-]*$/ };
}
