import { createEffect, on, Show } from "solid-js";
import { pickRunConfiguration, refreshRunChoices, restartProject, runChoices, running, runProject, stopProject } from "../lib/run";
import { t } from "../lib/i18n";
import { workspace } from "../lib/workspace";
import { ChevronDown, Play, RotateCcw, Square } from "./Icons";

/** Bouton Exécuter : ▶ lance l'application du projet, ■ l'arrête, ↻ la relance, ▾ change de configuration. */
export function RunWidget() {
  createEffect(on(workspace, () => void refreshRunChoices()));
  const label = () => running()?.task.label ?? runChoices()[0]?.label ?? t("Exécuter");
  return (
    <Show when={workspace()}>
      <div class="run-widget" classList={{ active: !!running() }}>
        <button class="run-config" title="Choisir la configuration à exécuter" onClick={() => void pickRunConfiguration()}>
          <span class="run-label">{label()}</span>
          <ChevronDown size={12} />
        </button>
        <Show
          when={running()}
          fallback={
            <button class="run-button run-start" title="Exécuter le projet (Ctrl+F5)" aria-label="Exécuter le projet" onClick={() => void runProject(runChoices()[0])}>
              <Play size={14} />
            </button>
          }
        >
          <button class="run-button" title="Relancer" aria-label="Relancer" onClick={restartProject}>
            <RotateCcw size={14} />
          </button>
          <button class="run-button run-stop" title="Arrêter" aria-label="Arrêter" onClick={stopProject}>
            <Square size={13} />
          </button>
        </Show>
      </div>
    </Show>
  );
}
