// Workspace ouvert : arborescence racine, surveillance disque, index de fichiers.
import { markWorkspaceOpened } from "./perf";
import { loadProjectWords } from "./spell";
import { startupNotice } from "./help";
import { checkOnStartup } from "./updater";
import { startAccountTracking } from "./claudeAccount";
import { createSignal } from "solid-js";
import { open } from "@tauri-apps/plugin-dialog";
import { t } from "./i18n";
import { fs, git, type Entry, type FileItem } from "./ipc";
import { baseName, norm, parentOf } from "./paths";
import { addRecent, parseRecent } from "./recentLogic";
import { loadSettings } from "./settings";
import { openPick, promptText } from "./ui";
import { dismiss, notify, notifyError } from "./notify";
import { closeAll, reloadCleanTabs, reloadEditorConfigs, restoreSession, setError, setWorkspace, tabs, workspace } from "./workspace";

const LAST_WORKSPACE = "atlas.lastWorkspace";
const RECENT = "atlas.recentWorkspaces";

export const [rootEntries, setRootEntries] = createSignal<Entry[]>([]);

/** Dernier lot de changements disque : dossiers dont le contenu a changé, ou `all`. */
export interface FsChange {
  dirs: Set<string>;
  all: boolean;
}
export const [fsChange, setFsChange] = createSignal<FsChange>({ dirs: new Set(), all: false }, { equals: false });

/** Garde l'identité des entrées inchangées pour que l'arbre conserve ses dossiers dépliés. */
export function mergeEntries(previous: Entry[] | null, next: Entry[]): Entry[] {
  if (!previous) return next;
  const byPath = new Map(previous.map((e) => [e.path, e]));
  return next.map((e) => {
    const old = byPath.get(e.path);
    return old && old.isDir === e.isDir ? old : e;
  });
}

export function affects(change: FsChange, dir: string) {
  return change.all || change.dirs.has(norm(dir));
}

let fileIndex: Promise<FileItem[]> | null = null;

/** Liste des fichiers pour l'ouverture rapide, calculée à la demande et invalidée par le watcher. */
export function files(): Promise<FileItem[]> {
  const root = workspace();
  if (!root) return Promise.resolve([]);
  if (!fileIndex) {
    fileIndex = fs.listFiles(root).catch((e) => {
      fileIndex = null;
      throw e;
    });
  }
  return fileIndex;
}

async function refreshRoot() {
  const root = workspace();
  if (root) setRootEntries(mergeEntries(rootEntries(), await fs.listDir(root)));
}

/** Changements disque : du watcher, ou signalés directement après une opération de l'explorateur. */
export function notifyChanged(paths: string[]) {
  const root = workspace();
  if (!root) return;
  const all = paths.some((p) => norm(p) === norm(root));
  const dirs = new Set(paths.map(parentOf));
  // Un dossier supprimé ou créé change aussi son parent ; un dossier modifié lui-même aussi.
  for (const p of paths) dirs.add(norm(p));
  fileIndex = null;
  setFsChange({ dirs, all });
  if (affects({ dirs, all }, root)) void refreshRoot().catch(() => {});
  const open = new Set(tabs.map((t) => norm(t.path)));
  if (all || paths.some((p) => open.has(norm(p)))) void reloadCleanTabs();
  if (all || paths.some((p) => /[\\/]\.editorconfig$/.test(p))) reloadEditorConfigs();
}

let listening = false;

export async function openWorkspace(dir: string) {
  const t0 = performance.now();
  try {
    const entries = await fs.listDir(dir);
    const previous = workspace();
    if (previous && norm(previous) !== norm(dir) && !(await closeAll())) return;
    setWorkspace(dir);
    setRootEntries(entries);
    void import("./extensions").then((m) => m.reloadForWorkspace()).catch(() => {});
    fileIndex = null;
    localStorage.setItem(LAST_WORKSPACE, dir);
    localStorage.setItem(RECENT, JSON.stringify(addRecent(recentWorkspaces(), dir)));
    if (!listening) {
      listening = true;
      void fs.onChanged(notifyChanged);
    }
    await fs.watch(dir).catch((e) => setError(`Surveillance des fichiers indisponible : ${e}`));
    void loadProjectWords(dir);
    if (tabs.length === 0) await restoreSession(dir);
    markWorkspaceOpened(performance.now() - t0);
  } catch (e) {
    setError(String(e));
  }
}

/** Dossiers ouverts récemment, le plus récent en tête. */
export function recentWorkspaces(): string[] {
  return parseRecent(localStorage.getItem(RECENT));
}

/** Retire un dossier de l'historique (supprimé ou déplacé). */
export function forgetRecent(dir: string) {
  const key = norm(dir).toLowerCase();
  localStorage.setItem(RECENT, JSON.stringify(recentWorkspaces().filter((d) => norm(d).toLowerCase() !== key)));
}

/** Ctrl+R : liste des projets récents, avec leur branche Git (si elle arrive vite). */
export async function showRecent() {
  const current = workspace();
  const dirs = recentWorkspaces().filter((d) => !current || norm(d).toLowerCase() !== norm(current).toLowerCase());
  if (dirs.length === 0) return void pickFolder();
  const branchOf = (dir: string) =>
    Promise.race([
      git.status(dir).then((s) => s?.branch ?? null).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
  const branches = await Promise.all(dirs.map(branchOf));
  openPick({
    placeholder: t("Projet récent à ouvrir (Échap pour annuler)"),
    items: [
      ...dirs.map((dir, i) => ({ id: dir, label: baseName(dir), detail: branches[i] ? `${dir} · ⎇ ${branches[i]}` : dir })),
      { id: "", label: t("Ouvrir un dossier…"), detail: "Ctrl+O" },
    ],
    onAccept: (id) => {
      if (!id) return void pickFolder();
      void fs.listDir(id).then(
        () => openWorkspace(id),
        () => {
          forgetRecent(id);
          setError(t("Le dossier {dir} n'existe plus : retiré des projets récents.", { dir: id }));
        },
      );
    },
  });
}

export async function pickFolder() {
  const dir = await open({ directory: true, multiple: false });
  if (typeof dir === "string") await openWorkspace(dir);
}

/** Clone un dépôt Git (adresse, puis dossier parent) et l'ouvre. */
export async function cloneRepository() {
  const url = (await promptText(t("Adresse du dépôt Git à cloner (https://… ou git@…)")))?.trim();
  if (!url) return;
  const parent = await open({ directory: true, multiple: false, title: t("Dossier où créer le clone") });
  if (typeof parent !== "string") return;
  const progress = notify(t("Clonage de {url}…", { url }), { timeout: 600_000, key: "git.clone" });
  try {
    const dir = await git.clone(url, parent);
    dismiss(progress);
    await openWorkspace(dir);
  } catch (e) {
    dismiss(progress);
    notifyError(t("Clonage impossible : {erreur}", { erreur: String(e) }));
  }
}

/** Au démarrage : paramètres, puis dernier dossier ouvert et ses onglets. */
export async function startup() {
  const problem = await loadSettings();
  if (problem) setError(problem);
  // Extensions : thèmes, snippets, langages et serveurs, avant d'ouvrir les fichiers.
  await import("./extensions").then((m) => m.loadExtensions()).catch((e) => console.warn("[extensions]", e));
  // Méthode de connexion de Claude : appliquée avant le premier processus, puis suivie.
  startAccountTracking();
  checkOnStartup();
  void startupNotice();
  const last = localStorage.getItem(LAST_WORKSPACE);
  if (last) await openWorkspace(last);
}
