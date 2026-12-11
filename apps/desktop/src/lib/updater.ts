// Mises à jour automatiques : Lumen lit `latest.json` dans la dernière release publique
// (ibrahim-stitou/lumen-releases), télécharge l'installeur signé en arrière-plan, puis propose
// « Redémarrer pour mettre à jour ». La signature est vérifiée par le plugin avec la clé
// publique de tauri.conf.json : un fichier modifié est refusé.
import { getTauriVersion, getVersion } from "@tauri-apps/api/app";
import { check, Update } from "@tauri-apps/plugin-updater";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { t } from "./i18n";
import { dismiss, notify, notifyError, notifyInfo } from "./notify";
import { settings } from "./settings";
import { confirmQuit } from "./workspace";
import { issueUrl } from "./issueLogic";
import { fs } from "./ipc";

/** Mise à jour téléchargée, prête à être installée au redémarrage. */
let ready: Update | null = null;
let busy = false;

/** Vérification au démarrage, discrète : rien n'est affiché s'il n'y a rien à faire. */
export function checkOnStartup() {
  // En développement, l'application n'est pas installée : rien à remplacer.
  if (import.meta.env.DEV || !settings["update.checkOnStartup"]) return;
  setTimeout(() => void checkForUpdates(false), 10_000);
}

/** `manual` : lancée par la commande, donc on répond aussi « à jour » ou l'erreur. */
export async function checkForUpdates(manual = true): Promise<void> {
  if (ready) return offerRestart(ready);
  if (busy) {
    if (manual) notifyInfo(t("Recherche de mise à jour déjà en cours…"));
    return;
  }
  busy = true;
  try {
    const update = await findUpdate();
    if (!update) {
      if (manual) notifyInfo(t("Lumen est à jour."));
      return;
    }
    const progress = manual ? notifyInfo(t("Téléchargement de Lumen {version}…", { version: update.version })) : null;
    await update.download();
    if (progress !== null) dismiss(progress);
    ready = update;
    offerRestart(update);
  } catch (e) {
    // Hors ligne ou dépôt injoignable : silencieux au démarrage, signalé si demandé.
    if (manual) notifyError(t("Impossible de vérifier les mises à jour : {error}", { error: String(e) }));
    else console.warn("mise à jour :", e);
  } finally {
    busy = false;
  }
}

/** Canal stable, ou préversions (repli sur le stable si leur fichier est introuvable). */
async function findUpdate(): Promise<Update | null> {
  if (settings["update.channel"] !== "preview") return check();
  try {
    const meta = await invoke<ConstructorParameters<typeof Update>[0] | null>("check_preview_update");
    return meta ? new Update(meta) : null;
  } catch (e) {
    console.warn("canal préversions indisponible, repli sur le canal stable :", e);
    return check();
  }
}

function offerRestart(update: Update) {
  notify(t("Lumen {version} est prêt à être installé.", { version: update.version }), {
    kind: "info",
    timeout: 60_000,
    actions: [
      { label: t("Redémarrer pour mettre à jour"), run: () => void installAndRestart(update) },
      { label: t("Plus tard"), run: () => {} },
    ],
  });
}

async function installAndRestart(update: Update) {
  // Fichiers modifiés : enregistrer ou abandonner d'abord, comme à la fermeture.
  if (!(await confirmQuit())) return;
  try {
    // Sous Windows, l'installeur ferme Lumen lui-même et le relance à la fin.
    await update.install();
    await relaunch();
  } catch (e) {
    notifyError(t("La mise à jour a échoué : {error}", { error: String(e) }));
  }
}

/** Version de Lumen et de son environnement, à joindre à un signalement de problème. */
export async function aboutText(): Promise<string> {
  const [version, tauri] = await Promise.all([getVersion(), getTauriVersion()]);
  return `Lumen ${version} · Tauri ${tauri} · ${navigator.userAgent}`;
}

/** Ouvre dans le navigateur un ticket prérempli (version, plateforme) sur le dépôt public. */
export async function reportIssue() {
  await fs.openExternal(issueUrl(await aboutText()));
}

/** Affiche la version de Lumen, avec de quoi la copier ou rechercher une mise à jour. */
export async function showAbout() {
  const text = await aboutText();
  const version = await getVersion();
  notify(t("Lumen {version}", { version }), {
    kind: "info",
    timeout: 20_000,
    actions: [
      { label: t("Copier les informations"), run: () => void navigator.clipboard.writeText(text) },
      { label: t("Rechercher des mises à jour"), run: () => void checkForUpdates() },
    ],
  });
}
