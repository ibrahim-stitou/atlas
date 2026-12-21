// Bouton Exécuter : lance l'application du projet (Spring Boot, Tomcat, Quarkus, npm dev, cargo run…).
import { createSignal } from "solid-js";
import { notifyInfo } from "./notify";
import { runTasks } from "./taskLogic";
import { taskTitle } from "./taskLogic";
import type { Task } from "./taskLogic";
import { detectTasks, runTask, stopTask } from "./tasks";
import type { Pane } from "./terminals";
import { startSelected } from "./launch";
import { openPick } from "./ui";
import { workspace } from "./workspace";

const LAST = "atlas.run.last";
const lastKey = (root: string) => `${LAST}:${root}`;
const keyOf = (t: Task) => `${t.source}:${t.label}`;

/** Configurations proposées pour le dossier ouvert, la dernière lancée en tête. */
export const [runChoices, setRunChoices] = createSignal<Task[]>([]);
/** Application lancée par le bouton (une à la fois). */
export const [running, setRunning] = createSignal<{ task: Task; pane: Pane } | null>(null);

export async function refreshRunChoices() {
  const root = workspace();
  if (!root) return setRunChoices([]);
  const tasks = await detectTasks(root).catch(() => []);
  if (workspace() === root) setRunChoices(runTasks(tasks, localStorage.getItem(lastKey(root)) ?? undefined));
}

/** Lance la configuration (par défaut la première) ; une application déjà lancée est arrêtée d'abord. */
export async function runProject(task?: Task) {
  const root = workspace();
  if (!root) return notifyInfo("Ouvrez un dossier avant d'exécuter un projet.");
  if (!task) {
    await refreshRunChoices();
    task = runChoices()[0];
  }
  if (!task) {
    // Rien à lancer par Maven, Gradle, npm… : configuration de lancement (F5), qui sait lancer un main ou un script.
    notifyInfo("Aucune application détectée (Spring Boot, Tomcat, npm dev/start…) : lancement de la configuration de débogage.");
    return startSelected();
  }
  stopProject();
  localStorage.setItem(lastKey(root), keyOf(task));
  setRunChoices((list) => [task!, ...list.filter((t) => keyOf(t) !== keyOf(task!))]);
  const current = task;
  void runTask(current, { onPane: (pane) => setRunning({ task: current, pane }) }).then(() => {
    if (running()?.task === current) setRunning(null);
  });
}

export function stopProject() {
  const r = running();
  if (!r) return;
  setRunning(null);
  stopTask(r.pane);
}

export function restartProject() {
  const r = running();
  void runProject(r?.task);
}

/** Choix d'une autre configuration. */
export async function pickRunConfiguration() {
  await refreshRunChoices();
  const list = runChoices();
  if (!list.length) return runProject();
  openPick({
    placeholder: "Configuration à exécuter",
    items: list.map((t, i) => ({ id: String(i), label: taskTitle(t), detail: t.command })),
    onAccept: (id) => void runProject(list[+id]),
  });
}
