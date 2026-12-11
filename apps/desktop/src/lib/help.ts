// Aide intégrée : fiche ouverte, et message au démarrage (bienvenue, nouvelle version).
import { getVersion } from "@tauri-apps/api/app";
import { createSignal } from "solid-js";
import { releaseNotesUrl, startupMessage } from "./helpLogic";
import { t } from "./i18n";
import { fs } from "./ipc";
import { notify } from "./notify";

export const [helpSheet, setHelpSheet] = createSignal<"keys" | "start" | null>(null);

const LAST_VERSION = "lumen.lastVersion";

export async function startupNotice() {
  const current = await getVersion().catch(() => null);
  if (!current) return;
  const previous = localStorage.getItem(LAST_VERSION);
  localStorage.setItem(LAST_VERSION, current);
  const message = startupMessage(previous, current);
  if (message === "welcome")
    notify(t("Bienvenue dans Lumen ! Ctrl+Maj+P donne accès à toutes les commandes."), {
      key: "welcome",
      actions: [{ label: t("Prise en main"), run: () => setHelpSheet("start") }],
    });
  if (message === "updated")
    notify(t("Lumen a été mis à jour en {version}.", { version: current }), {
      key: "updated",
      actions: [{ label: t("Notes de version"), run: () => void fs.openExternal(releaseNotesUrl(current)) }],
    });
}
