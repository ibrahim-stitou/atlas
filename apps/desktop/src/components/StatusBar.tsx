import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { system, type MemoryUsage } from "../lib/ipc";
import { languageName } from "../lib/languages";
import { activePath, workspace } from "../lib/workspace";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} Mo`;

export function StatusBar() {
  const [memory, setMemory] = createSignal<MemoryUsage | null>(null);
  onMount(() => {
    const tick = () => system.memoryUsage().then(setMemory).catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    onCleanup(() => clearInterval(id));
  });

  return (
    <footer class="statusbar">
      <span>{workspace() ?? "Aucun dossier"}</span>
      <span class="spacer" />
      <Show when={activePath()}>{(p) => <span>{languageName(p())}</span>}</Show>
      <Show when={memory()}>
        {(m) => (
          <span
            title={
              `Cœur Lumen : ${mb(m().core)}\n` +
              `Total avec ${m().processes - 1} processus enfants (WebView2, terminaux, Claude…) : ${mb(m().total)}\n` +
              "Mémoire privée (comme le Gestionnaire des tâches) ; RSS hors Windows."
            }
          >
            RAM {mb(m().total)}
          </span>
        )}
      </Show>
      <span class="brand">Powered by Claude</span>
    </footer>
  );
}
