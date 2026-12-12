import { createMemo, createSignal, For, Show } from "solid-js";
import { FilePlus, FolderInput, GitBranch, X } from "./Icons";
import { startCreate } from "../lib/explorer";
import { cloneRepository, forgetRecent, openWorkspace, pickFolder, recentWorkspaces, showRecent } from "../lib/project";
import { baseName, norm, parentOf } from "../lib/paths";
import { setHelpSheet } from "../lib/help";
import { setPalette } from "../lib/ui";
import { tabs, workspace } from "../lib/workspace";
import { commands } from "../lib/commands";
import { t } from "../lib/i18n";

const MAX_RECENT = 8;

const SHORTCUTS: [string, string][] = [
  ["Ctrl+P", "Ouvrir un fichier du projet"],
  ["Ctrl+Shift+P", "Toutes les commandes"],
  ["Ctrl+Shift+F", "Rechercher dans les fichiers"],
  ["Ctrl+J", "Afficher le terminal"],
  ["Ctrl+Shift+A", "Afficher Claude"],
  ["F1", "Tous les raccourcis clavier"],
];

/** Écran d'accueil (aucun onglet ouvert) : démarrer, projets récents, raccourcis, aide. */
export function Welcome() {
  // Relu à chaque affichage : l'historique est dans localStorage, pas dans un signal.
  const [version, setVersion] = createSignal(0);
  const recents = createMemo(() => {
    version();
    workspace();
    void tabs.length;
    return recentWorkspaces();
  });
  const current = (dir: string) => !!workspace() && norm(workspace()!).toLowerCase() === norm(dir).toLowerCase();
  const run = (id: string) => commands.find((c) => c.id === id)?.run();

  return (
    <div class="welcome">
      <div class="welcome-inner">
        <header class="welcome-header">
          <h1>Atlas</h1>
          <p>{t("Éditeur de code, avec Claude à vos côtés")}</p>
        </header>
        <div class="welcome-cols">
          <section>
            <h2>{t("Démarrer")}</h2>
            <button class="welcome-action" onClick={() => startCreate("file")} disabled={!workspace()}>
              <FilePlus size={16} />
              <span>{t("Nouveau fichier…")}</span>
              <kbd>Ctrl+N</kbd>
            </button>
            <button class="welcome-action" onClick={() => void pickFolder()}>
              <FolderInput size={16} />
              <span>{t("Ouvrir un dossier…")}</span>
              <kbd>Ctrl+O</kbd>
            </button>
            <button class="welcome-action" onClick={() => void cloneRepository()}>
              <GitBranch size={16} />
              <span>{t("Cloner un dépôt Git…")}</span>
            </button>

            <h2>{t("Récents")}</h2>
            <Show when={recents().length} fallback={<p class="welcome-muted">{t("Aucun projet récent.")}</p>}>
              <ul class="welcome-recents">
                <For each={recents().slice(0, MAX_RECENT)}>
                  {(dir) => (
                    <li>
                      <button class="welcome-recent" title={dir} onClick={() => !current(dir) && void openWorkspace(dir)}>
                        <span class="welcome-recent-name">{baseName(dir)}</span>
                        <span class="welcome-recent-path">{current(dir) ? t("ouvert") : parentOf(dir)}</span>
                      </button>
                      <button
                        class="welcome-forget"
                        title={t("Retirer de la liste")}
                        aria-label={t("Retirer de la liste")}
                        onClick={() => {
                          forgetRecent(dir);
                          setVersion((v) => v + 1);
                        }}
                      >
                        <X size={13} />
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={recents().length > MAX_RECENT}>
                <button class="welcome-more" onClick={() => showRecent()}>
                  {t("Plus…")} <kbd>Ctrl+R</kbd>
                </button>
              </Show>
            </Show>
          </section>

          <section>
            <h2>{t("Raccourcis utiles")}</h2>
            <dl class="welcome-keys">
              <For each={SHORTCUTS}>
                {([keys, label]) => (
                  <>
                    <dt>
                      <kbd>{keys}</kbd>
                    </dt>
                    <dd>{t(label)}</dd>
                  </>
                )}
              </For>
            </dl>
            <h2>{t("Aide")}</h2>
            <button class="welcome-link" onClick={() => setHelpSheet("start")}>
              {t("Prise en main")}
            </button>
            <button class="welcome-link" onClick={() => setPalette(">")}>
              {t("Toutes les commandes")}
            </button>
            <button class="welcome-link" onClick={() => run("settings.open")}>
              {t("Paramètres")}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
