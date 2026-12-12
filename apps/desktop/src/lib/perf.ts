// Mesures de performance suivies : démarrage, ouverture du dossier, indexation, RAM.
// Relevé par la commande « Aide : mesures de performance » et par les tests de bout en bout
// (window.__atlasPerf), qui les publient dans le résumé de la CI.
import { fs, system } from "./ipc";
import { appendOutput, setOutputChannel } from "./output";
import { formatPerf, type PerfReport } from "./perfLogic";
import { showPanel } from "./ui";
import { workspace } from "./workspace";

const STARTUP_KEY = "atlas.startupMs";

const marks: { startupMs: number | null; workspaceMs: number | null } = { startupMs: null, workspaceMs: null };

/** Interface affichée : durée depuis le lancement du processus. */
export async function markUiReady() {
  // Mesure du premier affichage, conservée si la page est rechargée.
  const kept = Number(sessionStorage.getItem(STARTUP_KEY));
  if (kept) return void (marks.startupMs = kept);
  const started = await system.processStarted().catch(() => null);
  // Page rechargée longtemps après le lancement (développement) : pas un démarrage.
  if (!started || performance.timeOrigin - started > 60_000) return;
  marks.startupMs = Date.now() - started;
  sessionStorage.setItem(STARTUP_KEY, String(marks.startupMs));
}

export function markWorkspaceOpened(ms: number) {
  marks.workspaceMs = ms;
}

export async function perfReport(): Promise<PerfReport> {
  const root = workspace();
  let indexMs: number | null = null;
  let files: number | null = null;
  if (root) {
    const t0 = performance.now();
    const list = await fs.listFiles(root).catch(() => null);
    if (list) [indexMs, files] = [performance.now() - t0, list.length];
  }
  const mem = await system.memoryUsage().catch(() => null);
  return {
    ...marks,
    indexMs,
    files,
    ramMb: mem ? Math.round(mem.total / 1024 / 1024) : null,
    processes: mem?.processes ?? null,
  };
}

export async function showPerfReport() {
  const lines = formatPerf(await perfReport());
  appendOutput("Performances", lines.join("\n"));
  setOutputChannel("Performances");
  showPanel("output");
}

(window as unknown as { __atlasPerf: typeof perfReport }).__atlasPerf = perfReport;
