// Actions de l'explorateur, partagées par l'arbre, le menu contextuel et la palette.
import { createSignal } from "solid-js";
import { notifyInfo } from "./notify";
import { ask } from "@tauri-apps/plugin-dialog";
import { fs } from "./ipc";
import { baseName, norm } from "./paths";
import { notifyChanged } from "./project";
import { setSidebarVisible, setSidebarView } from "./ui";
import { closeDeleted, openFile, renamePaths, setError, workspace } from "./workspace";

export type Editing =
  | { kind: "rename"; path: string }
  | { kind: "file" | "dir"; dir: string };

/** Entrée sélectionnée dans l'arbre (cible de F2, Suppr, Nouveau fichier…). */
export const [selected, setSelected] = createSignal<{ path: string; isDir: boolean; parent: string } | null>(null);
export const [editing, setEditing] = createSignal<Editing | null>(null);
/** Dossiers à déplier (création d'un fichier dans un dossier replié). */
export const [expandRequest, setExpandRequest] = createSignal<string | null>(null);

function targetDir(dir?: string) {
  if (dir) return dir;
  const sel = selected();
  if (sel) return sel.isDir ? sel.path : sel.parent;
  return workspace();
}

export function startCreate(kind: "file" | "dir", dir?: string) {
  const target = targetDir(dir);
  if (!target) return void notifyInfo("Ouvrez d'abord un dossier (Ctrl+O).");
  setSidebarView("explorer");
  setSidebarVisible(true);
  setExpandRequest(target);
  setEditing({ kind, dir: target });
}

export function startRename(path?: string) {
  const target = path ?? selected()?.path;
  if (target) setEditing({ kind: "rename", path: target });
}

export async function commitEdit(name: string) {
  const edit = editing();
  setEditing(null);
  name = name.trim();
  if (!edit || !name) return;
  try {
    if (edit.kind === "rename") {
      if (name === baseName(edit.path)) return;
      const to = await fs.rename(edit.path, name);
      renamePaths(edit.path, to);
      setSelected((s) => (s && norm(s.path) === norm(edit.path) ? { ...s, path: to } : s));
      notifyChanged([edit.path, to]);
    } else {
      const path = edit.kind === "file" ? await fs.createFile(edit.dir, name) : await fs.createDir(edit.dir, name);
      notifyChanged([path]);
      setSelected({ path, isDir: edit.kind === "dir", parent: edit.dir });
      if (edit.kind === "file") await openFile(path);
    }
  } catch (e) {
    setError(String(e));
  }
}

export async function removePath(path?: string) {
  const target = path ?? selected()?.path;
  if (!target) return;
  const ok = await ask(`Mettre « ${baseName(target)} » à la corbeille ?\nVous pourrez le restaurer depuis la corbeille du système.`, {
    title: "Lumen",
    kind: "warning",
    okLabel: "Mettre à la corbeille",
    cancelLabel: "Annuler",
  });
  if (!ok) return;
  try {
    await fs.trash(target);
    closeDeleted(target);
    if (selected() && norm(selected()!.path) === norm(target)) setSelected(null);
    notifyChanged([target]);
  } catch (e) {
    setError(String(e));
  }
}

export async function copyPath(path: string, relative = false) {
  const root = workspace();
  let text = path;
  if (relative && root) {
    const r = norm(root) + "/";
    const p = norm(path);
    if (p.startsWith(r)) text = p.slice(r.length);
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    setError(`Presse-papiers indisponible : ${e}`);
  }
}

export const reveal = (path: string) => void fs.reveal(path).catch((e) => setError(String(e)));
