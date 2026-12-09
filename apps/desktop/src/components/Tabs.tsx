import { For } from "solid-js";
import { activate, activePath, closeTab, tabs } from "../lib/workspace";

export function Tabs() {
  return (
    <div class="tabs">
      <For each={tabs}>
        {(tab) => (
          <div
            class="tab"
            classList={{ active: activePath() === tab.path }}
            onClick={() => activate(tab.path)}
            onAuxClick={(e) => e.button === 1 && closeTab(tab.path)}
            title={tab.path}
          >
            <span>{tab.name}</span>
            <button
              class="tab-close"
              classList={{ dirty: tab.dirty }}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(tab.path);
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
