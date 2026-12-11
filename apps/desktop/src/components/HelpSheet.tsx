// Aide intégrée : fiche des raccourcis (lecture seule, filtrable) et prise en main.
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { commands } from "../lib/commands";
import { groupShortcuts } from "../lib/helpLogic";
import { t } from "../lib/i18n";
import { pickFolder, showRecent } from "../lib/project";
import { setPalette, setSettingsView } from "../lib/ui";
import { X } from "./Icons";

import { helpSheet, setHelpSheet } from "../lib/help";

/** Raccourcis de l'éditeur lui-même (CodeMirror), absents de la liste des commandes. */
const EDITOR_KEYS = [
  { title: "Éditeur (intégré) : rechercher dans le fichier", keys: "Ctrl+F" },
  { title: "Éditeur (intégré) : occurrence suivante / précédente", keys: "F3 / Maj+F3" },
  { title: "Éditeur (intégré) : sélectionner l'occurrence suivante", keys: "Ctrl+D" },
  { title: "Éditeur (intégré) : sélectionner toutes les occurrences", keys: "Ctrl+Maj+L" },
  { title: "Éditeur (intégré) : déplacer la ligne", keys: "Alt+↑ / Alt+↓" },
  { title: "Éditeur (intégré) : dupliquer la ligne", keys: "Maj+Alt+↑ / Maj+Alt+↓" },
  { title: "Éditeur (intégré) : supprimer la ligne", keys: "Ctrl+Maj+K" },
  { title: "Éditeur (intégré) : commenter la ligne", keys: "Ctrl+/" },
  { title: "Éditeur (intégré) : commentaire de bloc", keys: "Maj+Alt+A" },
  { title: "Éditeur (intégré) : indenter / désindenter", keys: "Ctrl+] / Ctrl+[" },
  { title: "Éditeur (intégré) : replier / déplier", keys: "Ctrl+Maj+[ / Ctrl+Maj+]" },
  { title: "Éditeur (intégré) : tout replier / tout déplier", keys: "Ctrl+Alt+[ / Ctrl+Alt+]" },
  { title: "Éditeur (intégré) : suggestions", keys: "Ctrl+Espace" },
  { title: "Éditeur (intégré) : annuler / rétablir", keys: "Ctrl+Z / Ctrl+Y" },
  { title: "Éditeur (intégré) : curseur sur une autre ligne", keys: "Alt+clic" },
];

const TIPS: { keys: string; text: string }[] = [
  { keys: "Ctrl+P", text: "Aller à un fichier ; « : » pour une ligne, « @ » pour un symbole" },
  { keys: "Ctrl+Maj+P", text: "Toutes les commandes de Lumen" },
  { keys: "Ctrl+R", text: "Projets récents" },
  { keys: "Ctrl+Tab", text: "Fichier précédent (maintenir Ctrl pour parcourir)" },
  { keys: "Ctrl+Maj+F", text: "Rechercher dans le projet" },
  { keys: "Ctrl+`", text: "Terminal intégré" },
  { keys: "Ctrl+,", text: "Paramètres (thème, police, densité, mises à jour…)" },
  { keys: "Ctrl+Alt+Z", text: "Mode zen" },
];

export function HelpSheet() {
  const [query, setQuery] = createSignal("");
  onMount(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && helpSheet() && setHelpSheet(null);
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });
  const groups = () => groupShortcuts([...commands, ...EDITOR_KEYS], query());
  const run = (fn: () => unknown) => {
    setHelpSheet(null);
    void fn();
  };

  return (
    <Show when={helpSheet()}>
      {(tab) => (
        <div class="palette-backdrop" onClick={() => setHelpSheet(null)}>
          <div class="session-sheet help-sheet" role="dialog" aria-label={t("Aide")} onClick={(e) => e.stopPropagation()}>
            <header>
              <button classList={{ on: tab() === "start" }} onClick={() => setHelpSheet("start")}>
                {t("Prise en main")}
              </button>
              <button classList={{ on: tab() === "keys" }} onClick={() => setHelpSheet("keys")}>
                {t("Raccourcis clavier")}
              </button>
              <span class="spacer" />
              <button class="icon" title={t("Fermer (Échap)")} onClick={() => setHelpSheet(null)}>
                <X size={14} />
              </button>
            </header>
            <Show when={tab() === "start"}>
              <section>
                <h4>{t("Bienvenue dans Lumen")}</h4>
                <p class="muted">{t("Un éditeur léger, avec Claude Code intégré dans le panneau de droite.")}</p>
                <div class="help-actions">
                  <button onClick={() => run(pickFolder)}>{t("Ouvrir un dossier…")}</button>
                  <button onClick={() => run(showRecent)}>{t("Projets récents")}</button>
                  <button onClick={() => run(() => setSettingsView({ query: "" }))}>{t("Paramètres")}</button>
                </div>
              </section>
              <section class="help-tips">
                <h4>{t("L'essentiel au clavier")}</h4>
                <For each={TIPS}>
                  {(tip) => (
                    <div class="sheet-row">
                      <kbd class="sheet-key">{tip.keys}</kbd>
                      <span class="sheet-val">{t(tip.text)}</span>
                    </div>
                  )}
                </For>
                <p class="small muted">
                  {t("Tous les raccourcis : onglet « Raccourcis clavier » ou commande « Aide : raccourcis clavier ».")}{" "}
                  <button class="link" onClick={() => run(() => setPalette(">"))}>{t("Ouvrir la palette")}</button>
                </p>
              </section>
            </Show>
            <Show when={tab() === "keys"}>
              <input
                class="help-filter"
                placeholder={t("Filtrer (nom ou touche)…")}
                value={query()}
                onInput={(e) => setQuery(e.currentTarget.value)}
                ref={(el) => setTimeout(() => el.focus())}
              />
              <For each={groups()} fallback={<p class="muted">{t("Aucun raccourci ne correspond.")}</p>}>
                {([category, items]) => (
                  <section>
                    <h4>{t(category)}</h4>
                    <For each={items}>
                      {(item) => (
                        <div class="sheet-row">
                          <span class="sheet-val">{t(item.title.slice(item.title.indexOf(" : ") + 3))}</span>
                          <kbd class="help-keys">{item.keys}</kbd>
                        </div>
                      )}
                    </For>
                  </section>
                )}
              </For>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}
