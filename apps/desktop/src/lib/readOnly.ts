// Fichiers en lecture seule : attribut du fichier sur le disque, ou verrou posé dans Atlas.
// Les modifications au clavier sont refusées avec un avertissement qui propose de rendre le fichier modifiable.
import { EditorState, Transaction } from "@codemirror/state";
import { createEffect, createRoot, on } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { t } from "./i18n";
import { fs } from "./ipc";
import { notifyError, notifyWarning } from "./notify";
import { baseName, norm } from "./paths";
import { docPath, editorHooks, tabs } from "./workspace";

/** `file` : attribut du fichier ; `user` : verrou posé dans Atlas (le fichier n'est pas touché). */
export type Lock = "file" | "user";

const [locks, setLocks] = createStore<Record<string, Lock>>({});

export const lockOf = (path: string | null | undefined): Lock | undefined => (path ? locks[norm(path)] : undefined);

function setLock(path: string, lock: Lock | null) {
  setLocks(
    produce((all) => {
      if (lock) all[norm(path)] = lock;
      else delete all[norm(path)];
    }),
  );
}

let lastWarning = 0;
function warn(path: string) {
  // Une frappe répétée ne multiplie pas les avertissements.
  if (Date.now() - lastWarning < 3000) return;
  lastWarning = Date.now();
  notifyWarning(t("{name} est en lecture seule.", { name: baseName(path) }), [{ label: t("Rendre modifiable"), run: () => void unlock(path) }]);
}

export async function unlock(path: string) {
  if (lockOf(path) === "file") {
    try {
      await fs.setReadonly(path, false);
    } catch (e) {
      return void notifyError(t("Impossible de rendre {name} modifiable : {error}", { name: baseName(path), error: String(e) }));
    }
  }
  setLock(path, null);
}

/** Verrouille ou déverrouille le fichier dans Atlas. */
export function toggleReadOnly(path: string) {
  if (lockOf(path)) void unlock(path);
  else setLock(path, "user");
}

editorHooks.extensions.push(
  EditorState.transactionFilter.of((tr) => {
    // Seules les modifications de l'utilisateur sont refusées (pas le rechargement depuis le disque).
    if (!tr.docChanged || !tr.annotation(Transaction.userEvent)) return tr;
    const path = tr.startState.facet(docPath);
    if (!path || !lockOf(path)) return tr;
    warn(path);
    return [];
  }),
);

editorHooks.canSave.push((path) => {
  if (!lockOf(path)) return true;
  warn(path);
  return false;
});

editorHooks.closed.push((path) => setLock(path, null));

// Attribut lu à l'ouverture de chaque fichier.
createRoot(() =>
  createEffect(
    on(
      () => tabs.map((tab) => tab.path),
      (paths, previous) => {
        const known = new Set(previous ?? []);
        for (const path of paths) {
          if (known.has(path)) continue;
          void fs.isReadonly(path).then(
            (readonly) => readonly && !lockOf(path) && setLock(path, "file"),
            () => {},
          );
        }
      },
    ),
  ),
);
