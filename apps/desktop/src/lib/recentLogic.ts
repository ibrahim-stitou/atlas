import { norm } from "./paths";

/** Nombre de dossiers gardés dans l'historique des projets récents. */
export const MAX_RECENT = 15;

/** Place `dir` en tête des dossiers récents, sans doublon (casse et séparateurs ignorés). */
export function addRecent(list: string[], dir: string, max = MAX_RECENT): string[] {
  const key = norm(dir).toLowerCase();
  return [dir, ...list.filter((d) => norm(d).toLowerCase() !== key)].slice(0, max);
}

/** Liste relue du stockage local : uniquement des chaînes, au plus `max`. */
export function parseRecent(raw: string | null, max = MAX_RECENT): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((d): d is string => typeof d === "string" && d.length > 0).slice(0, max) : [];
  } catch {
    return [];
  }
}
