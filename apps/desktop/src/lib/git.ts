// État Git du workspace : statut, opérations, référence HEAD pour la gouttière.
import { withJob } from "./progress";
import { ask } from "@tauri-apps/plugin-dialog";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { baselines, refreshGitGutter } from "./gitGutter";
import { fs, git, type GitFile, type RepoStatus } from "./ipc";
import { norm } from "./paths";
import { fsChange } from "./project";
import { normalizeEol } from "./text";
import { activePath, setError, withView, workspace } from "./workspace";

export const [repo, setRepo] = createSignal<RepoStatus | null>(null);
/** Libellé de l'opération en cours (désactive les boutons), ou null. */
export const [gitBusy, setGitBusy] = createSignal<string | null>(null);

export const absPath = (file: string) => `${repo()?.root ?? ""}/${file}`;

export const isStaged = (f: GitFile) => !f.conflict && f.index !== "." && f.index !== "?";
export const isChanged = (f: GitFile) => f.conflict || f.worktree !== ".";

/** Lettre affichée : U non suivi, A ajouté, M modifié, D supprimé, R renommé, ! conflit. */
export function letterOf(f: GitFile, staged = false): string {
  if (f.conflict) return "!";
  if (staged) return f.index;
  if (f.worktree === "?") return "U";
  return f.worktree === "." ? f.index : f.worktree;
}

/** Lettre par chemin absolu normalisé, pour l'explorateur et les onglets. */
export const fileStates = createRoot(() =>
  createMemo(() => {
    const map = new Map<string, string>();
    for (const f of repo()?.files ?? []) map.set(norm(absPath(f.path)), letterOf(f));
    return map;
  }),
);

let timer: ReturnType<typeof setTimeout> | undefined;
export function refreshGit() {
  clearTimeout(timer);
  timer = setTimeout(() => void load(), 150);
}

async function load() {
  const root = workspace();
  if (!root) return setRepo(null);
  try {
    setRepo(await git.status(root));
  } catch (e) {
    setRepo(null);
    setError(String(e));
  }
  baselines.clear();
  await loadBaseline(activePath());
}

async function loadBaseline(path: string | null) {
  if (!path) return;
  const key = norm(path);
  if (!baselines.has(key)) {
    let text: string | null = null;
    if (repo()) text = await git.headText(path).catch(() => null);
    baselines.set(key, text === null ? null : normalizeEol(text));
  }
  if (activePath() === path) withView((v) => v.dispatch({ effects: refreshGitGutter.of(null) }));
}

createRoot(() => {
  createEffect(on(workspace, () => refreshGit()));
  createEffect(on(fsChange, () => refreshGit(), { defer: true }));
  createEffect(on(activePath, (p) => void loadBaseline(p)));
  // Commits, changements de branche faits dans un terminal ou un autre outil.
  window.addEventListener("focus", () => refreshGit());
});

async function op(label: string, fn: (root: string) => Promise<unknown>): Promise<boolean> {
  const r = repo();
  if (!r || gitBusy()) return false;
  setGitBusy(label);
  try {
    await fn(r.root);
    return true;
  } catch (e) {
    setError(String(e));
    return false;
  } finally {
    setGitBusy(null);
    await load();
  }
}

export const stage = (paths: string[]) => op("Indexation…", (root) => git.stage(root, paths));
export const unstage = (paths: string[]) => op("Désindexation…", (root) => git.unstage(root, paths));

/** Annule les modifications ; un fichier non suivi part à la corbeille. */
export async function discard(files: GitFile[]) {
  if (!files.length) return;
  const what = files.length === 1 ? `« ${files[0].path} »` : `${files.length} fichiers`;
  const ok = await ask(`Annuler les modifications de ${what} ? Les fichiers non suivis iront à la corbeille.`, {
    title: "Annuler les modifications",
    kind: "warning",
    okLabel: "Annuler les modifications",
    cancelLabel: "Garder",
  });
  if (!ok) return;
  const untracked = files.filter((f) => f.worktree === "?");
  const tracked = files.filter((f) => f.worktree !== "?").map((f) => f.path);
  await op("Annulation…", async (root) => {
    for (const f of untracked) await fs.trash(absPath(f.path));
    if (tracked.length) await git.discard(root, tracked);
  });
}

/** Valide l'index ; s'il est vide, indexe tout d'abord (comme le « smart commit » de VS Code). */
export function commit(message: string, amend = false): Promise<boolean> {
  return op("Validation…", async (root) => {
    if (!repo()?.files.some(isStaged) && !amend) await git.stage(root, ["."]);
    await git.commit(root, message.trim(), amend);
  });
}

export const sync = (action: "push" | "pull" | "fetch") => {
  const label = action === "push" ? "Publication…" : action === "pull" ? "Récupération…" : "Actualisation…";
  return op(label, (root) => withJob("Git", label, () => git.sync(root, action)));
};

export const switchBranch = (branch: string, create = false) =>
  op("Changement de branche…", (root) => git.switchBranch(root, branch, create));

export const listBranches = () => (repo() ? git.branches(repo()!.root) : Promise.resolve([]));
