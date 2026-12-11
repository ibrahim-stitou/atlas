// Travaux en cours affichés dans la barre d'état : serveurs de langage, tâches, Git distant, installations.

export interface Job {
  id: string;
  /** Ce qui travaille : « Pyright », « Git », « Tâche npm : build »… */
  source: string;
  title: string;
  message?: string;
  percentage?: number;
}

/** `$/progress` d'un serveur de langage (begin, report, end) appliqué au travail existant. */
export function applyLspProgress(
  job: Job | undefined,
  id: string,
  source: string,
  value: { kind?: string; title?: string; message?: string; percentage?: number } | undefined,
): Job | null {
  if (!value || value.kind === "end") return null;
  if (value.kind === "begin") return { id, source, title: value.title ?? "", message: value.message, percentage: value.percentage };
  if (value.kind === "report" && job) {
    return { ...job, message: value.message ?? job.message, percentage: value.percentage ?? job.percentage };
  }
  return job ?? null;
}

const describe = (j: Job) =>
  [j.source, j.title, j.message].filter(Boolean).join(" : ") + (j.percentage !== undefined ? ` (${Math.round(j.percentage)} %)` : "");

/** Texte court pour la barre d'état et détail complet pour l'infobulle. */
export function progressSummary(jobs: Job[]): { label: string; detail: string } | null {
  if (!jobs.length) return null;
  const first = jobs[0];
  const pct = first.percentage !== undefined ? ` ${Math.round(first.percentage)} %` : "";
  const more = jobs.length > 1 ? ` (+${jobs.length - 1})` : "";
  return { label: `${first.source}${first.title ? ` : ${first.title}` : ""}${pct}${more}`, detail: jobs.map(describe).join("\n") };
}
