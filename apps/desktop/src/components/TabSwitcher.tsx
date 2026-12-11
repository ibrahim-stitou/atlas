import { For, Show } from "solid-js";
import { t } from "../lib/i18n";
import { baseName, norm, parentOf, relativeTo } from "../lib/paths";
import { switcher } from "../lib/tabSwitcher";
import { tabs, workspace } from "../lib/workspace";

/** Dossier du fichier relatif au projet ; vide à la racine du projet. */
function folderOf(path: string) {
  const root = workspace();
  if (root && norm(parentOf(path)).toLowerCase() === norm(root).toLowerCase()) return "";
  return relativeTo(root, parentOf(path));
}

/** Liste affichée pendant Ctrl+Tab. */
export function TabSwitcher() {
  return (
    <Show when={switcher()}>
      {(s) => (
        <div class="tab-switcher" role="listbox" aria-label={t("Onglets ouverts")}>
          <For each={s().items}>
            {(path, i) => (
              <div class="tab-switcher-item" role="option" aria-selected={i() === s().index} classList={{ active: i() === s().index }}>
                <span class="name">
                  {tabs.find((tab) => tab.path === path)?.dirty ? "● " : ""}
                  {baseName(path)}
                </span>
                <span class="dir">{folderOf(path)}</span>
              </div>
            )}
          </For>
        </div>
      )}
    </Show>
  );
}
