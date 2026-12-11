// Workspace ouvert : arborescence racine, surveillance disque, index de fichiers.
import { checkOnStartup } from "./updater";
import { startAccountTracking } from "./claudeAccount";
import { createSignal } from "solid-js";
import { open } from "@tauri-apps/plugin-dialog";
import { fs, type Entry, type FileItem } from "./ipc";
import { norm, parentOf } from "./paths";
import { loadSettings } from "./settings";
import { closeAll, reloadCleanTabs, reloadEditorConfigs, restoreSession, setError, setWorkspace, tabs, workspace } from "./workspace";

const LAST_WORKSPACE = "lumen.lastWorkspace";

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
  try {
    const entries = await fs.listDir(dir);
    const previous = workspace();
    if (previous && norm(previous) !== norm(dir) && !(await closeAll())) return;
    setWorkspace(dir);
    setRootEntries(entries);
    fileIndex = null;
    localStorage.setItem(LAST_WORKSPACE, dir);
    if (!listening) {
      listening = true;
      void fs.onChanged(notifyChanged);
    }
    await fs.watch(dir).catch((e) => setError(`Surveillance des fichiers indisponible : ${e}`));
    if (tabs.length === 0) await restoreSession(dir);
  } catch (e) {
    setError(String(e));
  }
}

export async function pickFolder() {
  const dir = await open({ directory: true, multiple: false });
  if (typeof dir === "string") await openWorkspace(dir);
}

/** Au démarrage : paramètres, puis dernier dossier ouvert et ses onglets. */
export async function startup() {
  const problem = await loadSettings();
  if (problem) setError(problem);
  // Méthode de connexion de Claude : appliquée avant le premier processus, puis suivie.
  startAccountTracking();
  checkOnStartup();
  const last = localStorage.getItem(LAST_WORKSPACE);
  if (last) await openWorkspace(last);
}
