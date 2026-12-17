// Tâches : scripts détectés (npm, composer, cargo, artisan, docker compose) et tasks.json,
// lancées dans un terminal ; les erreurs de leur sortie remontent dans les problèmes.

import { t } from "./i18n";
import { beginJob } from "./progress";
import { fs } from "./ipc";
import { diagnostics, type LspDiagnostic, setTaskDiagnostics } from "./lsp";
import { notifyInfo, notifyWarning } from "./notify";
import { absoluteFrom, relativeTo } from "./paths";
import {
  artisanTasks,
  cargoTasks,
  gradleCommand,
  gradleTasks,
  mavenCommand,
  mavenTasks,
  commandArgs,
  composerTasks,
  composeServices,
  composeTasks,
  npmTasks,
  packageManager,
  parseProblems,
  type Task,
  tasksJsonTasks,
} from "./taskLogic";
import { closePane, defaultProfile, loadProfiles, openTerminal, type Pane } from "./terminals";
import { openPick, showPanel } from "./ui";
import { openFile, workspace } from "./workspace";

const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"];

const read = (path: string) => fs.readFile(path).catch(() => null);
const sep = (root: string) => (root.includes("\\") ? "\\" : "/");

/** Fichier docker compose à la racine, ou null. */
function composeFile(names: string[]): string | null {
  return COMPOSE_FILES.find((f) => names.includes(f)) ?? names.find((n) => /^(docker-)?compose\.[\w.-]+\.ya?ml$/.test(n)) ?? null;
}

export async function detectTasks(root: string): Promise<Task[]> {
  const names = (await fs.listDir(root).catch(() => [])).filter((e) => !e.isDir).map((e) => e.name);
  const at = (n: string) => `${root}${sep(root)}${n}`;
  const out: Task[] = [];
  for (const dir of [".atlas", ".vscode"]) {
    const text = await read(at(`${dir}${sep(root)}tasks.json`));
    if (text) out.push(...tasksJsonTasks(text, root, `${dir}/tasks.json`));
  }
  if (names.includes("package.json")) {
    const text = await read(at("package.json"));
    if (text) out.push(...npmTasks(text, packageManager(names)));
  }
  if (names.includes("composer.json")) {
    const text = await read(at("composer.json"));
    if (text) out.push(...composerTasks(text));
  }
  if (names.includes("artisan")) out.push(...artisanTasks());
  if (names.includes("Cargo.toml")) out.push(...cargoTasks());
  const windows = /win/i.test(navigator.platform);
  if (names.includes("pom.xml")) out.push(...mavenTasks((await read(at("pom.xml"))) ?? "", mavenCommand(names, windows)));
  const gradleBuild = names.find((n) => n === "build.gradle" || n === "build.gradle.kts");
  if (gradleBuild) out.push(...gradleTasks((await read(at(gradleBuild))) ?? "", gradleCommand(names, windows)));
  const compose = composeFile(names);
  if (compose) out.push(...composeTasks(compose, composeServices((await read(at(compose))) ?? "")));
  return out;
}

// ── Exécution ──────────────────────────────────────────────────────────────

let lastTask: Task | null = null;
const MAX_OUTPUT = 2_000_000;

/** Tâches en cours arrêtables : fin de suivi sans attendre la sortie du shell. */
const stoppers = new Map<Pane, () => void>();

/** Arrête une tâche lancée par runTask : ferme son terminal, ce qui tue le processus. */
export function stopTask(pane: Pane) {
  stoppers.get(pane)?.();
  closePane(pane);
}

/** Lance une tâche dans un terminal ; résout avec son code de sortie (null si arrêtée). */
export async function runTask(task: Task, opts: { onPane?: (pane: Pane) => void } = {}): Promise<number | null> {
  const root = workspace();
  if (!root) {
    notifyInfo("Ouvrez un dossier avant de lancer une tâche.");
    return null;
  }
  lastTask = task;
  // WSL exécuterait la commande sous Linux, loin des outils Windows du projet.
  let profile = await defaultProfile();
  if (profile?.id === "wsl") profile = (await loadProfiles()).find((p) => p.id !== "wsl") ?? profile;
  const cwd = task.cwd ? absoluteFrom(root, task.cwd) : root;
  let output = "";
  const job = beginJob(t("Tâche"), task.label);
  let ended = false;
  const done = () => {
    if (ended) return false;
    ended = true;
    job();
    return true;
  };
  return new Promise((resolve) => {
    const pane = openTerminal({
      title: `${task.source} : ${task.label}`,
      cwd,
      shell: profile ? { program: profile.program, args: commandArgs(profile.id, task.command) } : undefined,
      onOutput: (data) => {
        if (output.length < MAX_OUTPUT) output += data;
      },
      onExit: (code) => {
        if (pane) stoppers.delete(pane);
        if (!done()) return;
        finish(task, cwd, output, code);
        resolve(code);
      },
    });
    if (pane) {
      stoppers.set(pane, () => {
        stoppers.delete(pane);
        if (done()) resolve(null);
      });
      opts.onPane?.(pane);
    }
    // Terminal refusé (limite atteinte…) : pas de fin à attendre.
    if (!pane) {
      done();
      resolve(null);
    }
  });
}

function finish(task: Task, cwd: string, output: string, code: number | null) {
  const problems = parseProblems(output);
  const byPath: Record<string, LspDiagnostic[]> = {};
  for (const p of problems) {
    const path = absoluteFrom(cwd, p.file);
    const pos = { line: p.line - 1, character: Math.max(0, p.column - 1) };
    (byPath[path] ??= []).push({
      range: { start: pos, end: pos },
      severity: p.severity === "error" ? 1 : 2,
      message: p.message,
      source: [`tâche ${task.label}`, p.source].filter(Boolean).join(" · "),
    });
  }
  setTaskDiagnostics(byPath);
  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.length - errors;
  const name = `« ${task.source} : ${task.label} »`;
  if (problems.length) {
    const parts = [errors && `${errors} erreur${errors > 1 ? "s" : ""}`, warnings && `${warnings} avertissement${warnings > 1 ? "s" : ""}`].filter(Boolean);
    notifyWarning(`Tâche ${name} : ${parts.join(", ")}.`, [{ label: "Voir les problèmes", run: () => showPanel("problems") }]);
  } else if (code) notifyWarning(`La tâche ${name} a échoué (code ${code}).`);
  else if (code === 0) notifyInfo(`Tâche ${name} terminée.`);
}

/** Liste des tâches détectées, filtrée sur un groupe éventuel. */
export async function pickTask(group?: Task["group"]) {
  const root = workspace();
  if (!root) return notifyInfo("Ouvrez un dossier avant de lancer une tâche.");
  const all = await detectTasks(root);
  const tasks = group ? all.filter((t) => t.group === group) : all;
  if (group) {
    const preferred = tasks.find((t) => t.isDefault) ?? (tasks.length === 1 ? tasks[0] : null);
    if (preferred) return runTask(preferred);
  }
  if (!tasks.length)
    return notifyInfo(
      group
        ? `Aucune tâche de ${group === "build" ? "compilation" : "test"} trouvée.`
        : "Aucune tâche trouvée : package.json, composer.json, Cargo.toml, pom.xml, build.gradle, artisan, docker compose ou .vscode/tasks.json.",
    );
  openPick({
    placeholder: group ? `Tâche de ${group === "build" ? "compilation" : "test"}` : "Tâche à lancer",
    items: tasks.map((t, i) => ({ id: String(i), label: `${t.source} : ${t.label}`, detail: t.command })),
    current: lastTask ? String(tasks.findIndex((t) => t.command === lastTask!.command && t.label === lastTask!.label)) : undefined,
    onAccept: (id) => void runTask(tasks[+id]),
  });
}

export function rerunTask() {
  if (lastTask) void runTask(lastTask);
  else void pickTask();
}

// ── Docker compose ─────────────────────────────────────────────────────────

/** Shell interactif dans un service docker compose. */
export async function composeShell() {
  const root = workspace();
  if (!root) return;
  const names = (await fs.listDir(root).catch(() => [])).map((e) => e.name);
  const file = composeFile(names);
  if (!file) return notifyInfo("Aucun fichier docker compose à la racine du projet.");
  const services = composeServices((await read(`${root}${sep(root)}${file}`)) ?? "");
  if (!services.length) return notifyInfo(`Aucun service trouvé dans ${file}.`);
  openPick({
    placeholder: "Service où ouvrir un shell",
    items: services.map((s) => ({ id: s, label: s, detail: `docker compose exec ${s}` })),
    onAccept: (service) =>
      void openTerminal({
        title: `${service} (docker)`,
        cwd: root,
        shell: { program: "docker", args: ["compose", "-f", file, "exec", service, "sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"] },
      }),
  });
}

// ── Problèmes ──────────────────────────────────────────────────────────────

/** Tous les problèmes connus (serveurs de langage et tâches), fichier par fichier. */
export function showAllProblems() {
  const root = workspace();
  const items: { id: string; label: string; detail?: string }[] = [];
  const targets: { path: string; line: number; column: number }[] = [];
  const entries = Object.entries(diagnostics).sort(([a], [b]) => a.localeCompare(b));
  for (const [path, list] of entries)
    for (const d of [...list].sort((a, b) => (a.severity ?? 1) - (b.severity ?? 1) || a.range.start.line - b.range.start.line)) {
      const line = d.range.start.line + 1;
      items.push({
        id: String(targets.length),
        label: `${(d.severity ?? 1) === 1 ? "⊗" : "⚠"} ${d.message.split("\n")[0]}`,
        detail: `${relativeTo(root, path)}:${line}${d.source ? ` · ${d.source}` : ""}`,
      });
      targets.push({ path, line, column: d.range.start.character });
    }
  if (!items.length) return notifyInfo("Aucun problème.");
  openPick({
    placeholder: `${items.length} problème${items.length > 1 ? "s" : ""}`,
    items,
    onAccept: (id) => {
      const t = targets[+id];
      void openFile(t.path.replace(/\//g, root?.includes("\\") ? "\\" : "/"), { line: t.line, column: t.column });
    },
  });
}
