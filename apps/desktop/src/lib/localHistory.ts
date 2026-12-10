// Historique local : une copie à chaque enregistrement (côté Rust), comparaison et restauration.
import { setDiffTarget } from "../components/DiffView";
import { localHistory } from "./ipc";
import { relativeTime } from "./navLogic";
import { notifyInfo } from "./notify";
import { baseName, norm } from "./paths";
import { settings } from "./settings";
import { openPick } from "./ui";
import { activePath, editorHooks } from "./workspace";

/** Fichiers dont la version d'avant la première modification de la session est déjà gardée. */
const seeded = new Set<string>();

editorHooks.saved.push((path, text, previous) => {
  if (!settings["files.localHistory"]) return;
  const max = settings["files.localHistoryMax"];
  void (async () => {
    // Premier enregistrement de la session : l'état d'origine est gardé aussi, pour pouvoir y revenir.
    if (!seeded.has(norm(path))) {
      seeded.add(norm(path));
      if (previous !== text) await localHistory.save(path, previous, max).catch(() => {});
    }
    await localHistory.save(path, text, max).catch(() => {});
  })();
});

const size = (n: number) => (n < 1024 ? `${n} o` : `${(n / 1024).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Ko`);

/** Liste les versions du fichier actif ; la version choisie s'ouvre en comparaison. */
export async function showLocalHistory(path = activePath()) {
  if (!path) return;
  const versions = await localHistory.list(path).catch(() => []);
  if (!versions.length) {
    return void notifyInfo(
      settings["files.localHistory"]
        ? `Aucune version enregistrée de ${baseName(path)} pour l'instant.`
        : "L'historique local est désactivé (Paramètres › Fichiers).",
    );
  }
  openPick({
    placeholder: `Historique local de ${baseName(path)} : choisir une version à comparer`,
    items: versions.map((v, i) => ({
      id: v.id,
      label: relativeTime(v.time),
      detail: `${size(v.size)}${i === 0 ? " · dernière version enregistrée" : ""}`,
    })),
    onAccept: (id) => {
      const v = versions.find((x) => x.id === id);
      if (v) setDiffTarget({ kind: "history", path, id, label: relativeTime(v.time) });
    },
  });
}
