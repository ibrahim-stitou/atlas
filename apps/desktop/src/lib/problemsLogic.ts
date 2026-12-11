// Vue Problèmes : regroupement par fichier et filtres, sans dépendance à l'interface.
import { norm } from "./paths";

export interface Diag {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  severity?: number;
  message: string;
  source?: string;
  code?: string | number;
}

export interface ProblemFilter {
  errors: boolean;
  warnings: boolean;
  /** Informations et indices (sévérités 3 et 4). */
  infos: boolean;
  /** Texte cherché dans le message, la source, le code et le chemin (sans casse). */
  text: string;
  /** Chemin du fichier actif quand on ne veut que lui, sinon null. */
  only: string | null;
}

export interface ProblemGroup {
  path: string;
  items: Diag[];
  errors: number;
  warnings: number;
}

/** Sévérité LSP normalisée : absente = erreur. */
export const severityOf = (d: Diag) => d.severity ?? 1;

function kept(d: Diag, f: ProblemFilter) {
  const s = severityOf(d);
  return s === 1 ? f.errors : s === 2 ? f.warnings : f.infos;
}

/** Fichiers ayant au moins un problème retenu : erreurs d'abord, puis par chemin ; lignes dans l'ordre. */
export function groupProblems(all: Record<string, Diag[]>, filter: ProblemFilter, rel: (path: string) => string): ProblemGroup[] {
  const needle = filter.text.trim().toLowerCase();
  const only = filter.only ? norm(filter.only) : null;
  const groups: ProblemGroup[] = [];
  for (const [path, list] of Object.entries(all)) {
    if (only && norm(path) !== only) continue;
    const relPath = rel(path).toLowerCase();
    const items = list
      .filter((d) => kept(d, filter))
      .filter(
        (d) =>
          !needle ||
          relPath.includes(needle) ||
          d.message.toLowerCase().includes(needle) ||
          (d.source ?? "").toLowerCase().includes(needle) ||
          String(d.code ?? "").toLowerCase().includes(needle),
      )
      .sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character || severityOf(a) - severityOf(b));
    if (!items.length) continue;
    groups.push({
      path,
      items,
      errors: items.filter((d) => severityOf(d) === 1).length,
      warnings: items.filter((d) => severityOf(d) === 2).length,
    });
  }
  return groups.sort((a, b) => Number(b.errors > 0) - Number(a.errors > 0) || rel(a.path).localeCompare(rel(b.path)));
}
