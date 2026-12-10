import { createEffect, For } from "solid-js";
import { copyPath, reveal } from "../lib/explorer";
import { activate, activePath, closeAll, closeOthers, closeTab, closeToRight, tabs } from "../lib/workspace";
import { openMenu } from "./ContextMenu";
import { FileIcon } from "./Icons";

export function Tabs() {
  return (
    <div
      class="tabs"
      ref={(el) =>
        // L'onglet actif reste visible quand la barre défile.
        createEffect(() => {
          activePath();
          queueMicrotask(() => el.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
        })
      }
      onWheel={(e) => {
        // Molette verticale : défilement horizontal des onglets.
        if (e.deltaY && !e.deltaX) {
          e.currentTarget.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      }}
    >
      <For each={tabs}>
        {(tab) => (
          <div
            class="tab"
            classList={{ active: activePath() === tab.path }}
            onClick={() => activate(tab.path)}
            onAuxClick={(e) => e.button === 1 && void closeTab(tab.path)}
            onContextMenu={(e) =>
              openMenu(e, [
                { label: "Fermer", keys: "Ctrl+W", run: () => void closeTab(tab.path) },
                { label: "Fermer les autres", run: () => void closeOthers(tab.path) },
                { label: "Fermer les onglets à droite", run: () => void closeToRight(tab.path) },
                { label: "Fermer tout", run: () => void closeAll() },
                "separator",
                { label: "Copier le chemin", run: () => void copyPath(tab.path) },
                { label: "Copier le chemin relatif", run: () => void copyPath(tab.path, true) },
                { label: "Afficher dans l'explorateur du système", run: () => reveal(tab.path) },
              ])
            }
            title={tab.path}
          >
            <FileIcon name={tab.name} size={14} />
            <span>{tab.name}</span>
            <button
              class="tab-close"
              classList={{ dirty: tab.dirty }}
              onClick={(e) => {
                e.stopPropagation();
                void closeTab(tab.path);
              }}
              aria-label="Fermer"
            >
              {tab.dirty ? "●" : "×"}
            </button>
          </div>
        )}
      </For>
    </div>
  );
}
