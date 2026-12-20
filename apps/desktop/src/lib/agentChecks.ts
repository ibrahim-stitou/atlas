// Vérifications des extensions sur le lot de modifications de Claude (« Modifié par Claude »).
import { createSignal } from "solid-js";
import { type AgentCheckContribution, type CheckFinding, parseFindings } from "./extensionsLogic";
import { relativeTo } from "./paths";
import { workspace } from "./workspace";

export interface AgentCheck extends AgentCheckContribution {
  extension: string;
  extensionName: string;
  main: string;
}

export interface CheckResult {
  check: AgentCheck;
  findings: CheckFinding[];
  /** Vérification impossible (erreur du composant, réponse illisible, délai dépassé). */
  error?: string;
}

export interface CheckRun {
  running: boolean;
  /** Chemins relatifs vérifiés. */
  files: string[];
  results: CheckResult[];
}

/** Vérifications des extensions actives. */
export const [agentChecks, setAgentChecks] = createSignal<AgentCheck[]>([]);
/** Dernier passage des vérifications sur le lot. */
export const [checkRun, setCheckRun] = createSignal<CheckRun | null>(null);

const CHECK_TIMEOUT_MS = 60_000;
let generation = 0;

/** Fichiers du lot dans le projet, en chemins relatifs (les autres ne sont pas vérifiés). */
export function projectFiles(paths: readonly string[]): string[] {
  const root = workspace();
  if (!root) return [];
  // Hors du projet, `relativeTo` rend le chemin absolu : écarté.
  return [...new Set(paths.map((p) => relativeTo(root, p)).filter((p) => !/^([a-zA-Z]:)?\//.test(p)))];
}

async function runOne(check: AgentCheck, files: string[]): Promise<CheckResult> {
  const { runExtensionCommand } = await import("./extensionHost");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = Symbol("late");
  const timeout = new Promise<typeof late>((resolve) => (timer = setTimeout(() => resolve(late), CHECK_TIMEOUT_MS)));
  const value = await Promise.race([runExtensionCommand(check.extension, check.main, check.command, { files }), timeout]);
  clearTimeout(timer);
  if (value === late) return { check, findings: [], error: "pas de réponse en 60 s" };
  if (value === undefined) return { check, findings: [], error: "erreur de l'extension" };
  const findings = parseFindings(value, files);
  return findings ? { check, findings } : { check, findings: [], error: "réponse illisible" };
}

/** Lance toutes les vérifications sur les fichiers du lot ; un nouveau passage remplace le précédent. */
export async function runAgentChecks(paths: readonly string[]) {
  const checks = agentChecks();
  const files = projectFiles(paths);
  if (!checks.length || !files.length) return setCheckRun(null);
  const id = ++generation;
  setCheckRun({ running: true, files, results: [] });
  const results = await Promise.all(checks.map((c) => runOne(c, files)));
  if (id === generation) setCheckRun({ running: false, files, results });
}

/** Le lot a été vidé (tout gardé, tout annulé, nouvelle conversation). */
export function clearAgentChecks() {
  generation++;
  setCheckRun(null);
}
