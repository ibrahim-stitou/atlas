import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { listBranches, repo, switchBranch } from "../lib/git";
import { system, type MemoryUsage } from "../lib/ipc";
import { languageName } from "../lib/languages";
import { settings } from "../lib/settings";
import { setPalette, showSidebar } from "../lib/ui";
import { activePath, cursor, setEol, setError, tabs, workspace } from "../lib/workspace";
import { openMenu } from "./ContextMenu";

/** Menu des branches locales ; un clic change de branche. */
export async function branchMenu(e: MouseEvent) {
  const x = e.clientX;
  const y = e.clientY;
  try {
    const current = repo()?.branch;
    const names = await listBranches();
    const fake = { clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} } as MouseEvent;
    openMenu(
      fake,
      names.map((name) => ({
        label: name === current ? `● ${name}` : name,
        disabled: name === current,
        run: () => void switchBranch(name),
      })),
    );
  } catch (err) {
    setError(String(err));
  }
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} Mo`;

export function StatusBar() {
  const [memory, setMemory] = createSignal<MemoryUsage | null>(null);
  onMount(() => {
    const tick = () => system.memoryUsage().then(setMemory).catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    onCleanup(() => clearInterval(id));
  });

  const activeTab = () => tabs.find((t) => t.path === activePath());

  return (
    <footer class="statusbar">
      <Show when={repo()}>
        {(r) => (
          <>
            <button class="status-item" title="Changer de branche" onClick={(e) => void branchMenu(e)}>
              ⎇ {r().branch ?? "HEAD détachée"}
            </button>
            <button class="status-item" title="Contrôle de code source (Ctrl+Shift+G)" onClick={() => showSidebar("git")}>
              {r().ahead || r().behind ? `↑${r().ahead} ↓${r().behind} · ` : ""}
              {r().files.length} modif.
            </button>
          </>
        )}
      </Show>
      <span>{workspace() ?? "Aucun dossier"}</span>
      <span class="spacer" />
      <Show when={activeTab()}>
        {(tab) => (
          <>
            <button class="status-item" title="Aller à la ligne (Ctrl+G)" onClick={() => setPalette(":")}>
              Ln {cursor().line}, Col {cursor().column}
              {cursor().selected ? ` (${cursor().selected} sélectionnés)` : ""}
            </button>
            <span title="Taille de tabulation (paramètre editor.tabSize)">Espaces : {settings["editor.tabSize"]}</span>
            <button
              class="status-item"
              title="Fin de ligne : cliquer pour basculer LF / CRLF (appliqué à l'enregistrement)"
              onClick={() => setEol(tab().path, tab().eol === "\n" ? "\r\n" : "\n")}
            >
              {tab().eol === "\n" ? "LF" : "CRLF"}
            </button>
            <span>{languageName(tab().path)}</span>
          </>
        )}
      </Show>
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
