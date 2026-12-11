// Mesures de performance : mise en forme du relevé (démarrage, RAM au repos, gros projet).

export interface PerfReport {
  /** Lancement du processus → interface affichée. */
  startupMs: number | null;
  /** Ouverture du dernier dossier (arborescence et onglets restaurés). */
  workspaceMs: number | null;
  /** Indexation des fichiers du projet (ouverture rapide, Ctrl+P). */
  indexMs: number | null;
  files: number | null;
  /** RAM de Lumen et de ses processus (Mo). */
  ramMb: number | null;
  processes: number | null;
}

const ms = (v: number | null) => (v === null ? "—" : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(2)} s`);

export function formatPerf(r: PerfReport): string[] {
  return [
    `Démarrage (processus → interface) : ${ms(r.startupMs)}`,
    `Ouverture du dossier : ${ms(r.workspaceMs)}`,
    `Indexation : ${ms(r.indexMs)}${r.files === null ? "" : ` (${r.files.toLocaleString("fr-FR")} fichiers)`}`,
    `RAM : ${r.ramMb === null ? "—" : `${r.ramMb} Mo`}${r.processes === null ? "" : ` (${r.processes} processus)`}`,
  ];
}

/** Tableau Markdown, pour le résumé de la CI. */
export function perfMarkdown(r: PerfReport): string {
  return ["| Mesure | Valeur |", "|---|---|", ...formatPerf(r).map((l) => `| ${l.replace(" : ", " | ")} |`)].join("\n");
}
