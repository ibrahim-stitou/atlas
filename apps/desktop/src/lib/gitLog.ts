// Historique des commits : vue par-dessus l'éditeur, du dépôt entier ou d'un fichier.
import { createSignal } from "solid-js";
import { repo } from "./git";
import { notifyInfo } from "./notify";
import { relativeTo } from "./paths";
import { activePath } from "./workspace";

export interface LogTarget {
  /** Fichier suivi (chemin relatif), ou null pour tout le dépôt. */
  path: string | null;
  /** Commit à sélectionner à l'ouverture. */
  select?: string;
}

export const [logTarget, setLogTarget] = createSignal<LogTarget | null>(null);

export function openGitLog(path: string | null = null, select?: string) {
  if (!repo()) return void notifyInfo("Ce dossier n'est pas dans un dépôt Git.");
  setLogTarget({ path, select });
}

/** Historique du fichier actif. */
export function openFileHistory() {
  const r = repo();
  const path = activePath();
  if (!r) return void notifyInfo("Ce dossier n'est pas dans un dépôt Git.");
  if (!path) return void notifyInfo("Aucun fichier actif.");
  openGitLog(relativeTo(r.root, path));
}
