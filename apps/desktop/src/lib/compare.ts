// Comparer deux fichiers quelconques, ou un fichier avec le presse-papiers (vue de diff en lecture seule).
import { createSignal } from "solid-js";
import { setDiffTarget } from "../components/DiffView";
import { t } from "./i18n";
import { fs } from "./ipc";
import { notifyError, notifyInfo } from "./notify";
import { baseName, relativeTo } from "./paths";
import { openPick } from "./ui";
import { activePath, workspace } from "./workspace";

/** Fichier choisi par « Sélectionner pour comparer », en attente du second. */
export const [compareBase, setCompareBase] = createSignal<string | null>(null);

/** `left` à gauche (référence), `right` à droite. */
export function compareFiles(left: string, right: string) {
  setCompareBase(null);
  setDiffTarget({ kind: "files", path: right, left });
}

/** Choisit un fichier du projet à comparer avec le fichier actif. */
export async function compareActiveWith() {
  const active = activePath();
  const root = workspace();
  if (!active || !root) return notifyInfo(t("Ouvrez un fichier à comparer."));
  const files = await fs.listFiles(root).catch(() => []);
  openPick({
    placeholder: t("Comparer {name} avec…", { name: baseName(active) }),
    items: files.filter((f) => f.path !== active).map((f) => ({ id: f.path, label: baseName(f.path), detail: relativeTo(root, f.path) })),
    onAccept: (id) => compareFiles(id, active),
  });
}

export async function compareWithClipboard() {
  const active = activePath();
  if (!active) return notifyInfo(t("Ouvrez un fichier à comparer."));
  try {
    const text = await navigator.clipboard.readText();
    setDiffTarget({ kind: "clipboard", path: active, text });
  } catch (e) {
    notifyError(t("Presse-papiers illisible : {error}", { error: String(e) }));
  }
}
