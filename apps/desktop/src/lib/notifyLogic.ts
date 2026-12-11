// Où va une notification : bulle, historique seul (Ne pas déranger), ou nulle part (masquée).
import type { NoticeKind } from "./notify";

export type Route = "toast" | "history" | "muted";

export function routeNotice(kind: NoticeKind, key: string, muted: ReadonlySet<string>, doNotDisturb: boolean): Route {
  // Les erreurs passent toujours : une action a échoué, l'utilisateur doit le savoir.
  if (kind === "error") return "toast";
  if (muted.has(key)) return "muted";
  return doNotDisturb ? "history" : "toast";
}

/** Messages masqués enregistrés (tableau JSON de chaînes), tolérant aux valeurs invalides. */
export function parseMuted(raw: string | null): Set<string> {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}
