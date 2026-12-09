import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { open } from "@tauri-apps/plugin-dialog";
import { ClaudePanel } from "./components/ClaudePanel";
import { Explorer } from "./components/Explorer";
import { StatusBar } from "./components/StatusBar";
import { Tabs } from "./components/Tabs";
import { fs, type Entry } from "./lib/ipc";
import { error, mountEditor, saveActive, setError, setWorkspace, tabs, workspace } from "./lib/workspace";

const LAST_WORKSPACE = "lumen.lastWorkspace";

export function App() {
  const [root, setRoot] = createSignal<Entry[]>([]);
  let editorHost!: HTMLDivElement;

  const openWorkspace = async (dir: string) => {
    try {
      setRoot(await fs.listDir(dir));
      setWorkspace(dir);
      localStorage.setItem(LAST_WORKSPACE, dir);
    } catch (e) {
      setError(String(e));
    }
  };

  const pickFolder = async () => {
    const dir = await open({ directory: true, multiple: false });
    if (typeof dir === "string") await openWorkspace(dir);
  };

  onMount(() => {
    onCleanup(mountEditor(editorHost));
    const last = localStorage.getItem(LAST_WORKSPACE);
    if (last) void openWorkspace(last);

    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "s") {
        e.preventDefault();
        void saveActive();
      } else if (e.key === "o") {
        e.preventDefault();
        void pickFolder();
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  return (
    <div class="app">
      <nav class="sidebar">
        <header class="sidebar-header">
          <span title={workspace() ?? ""}>{workspace()?.split(/[\/]/).pop() ?? "Explorateur"}</span>
          <button onClick={pickFolder} title="Ouvrir un dossier (Ctrl+O)">Ouvrir…</button>
        </header>
        <Explorer root={root()} />
      </nav>

      <main class="main">
        <Tabs />
        <Show when={error()}>
          {(msg) => (
            <div class="banner" onClick={() => setError(null)}>
              {msg()}
            </div>
          )}
        </Show>
        <div class="editor" ref={editorHost} classList={{ empty: tabs.length === 0 }} />
        <Show when={tabs.length === 0}>
          <div class="welcome">
            <h1>Lumen</h1>
            <p>Ctrl+O : ouvrir un dossier · Ctrl+S : enregistrer</p>
          </div>
        </Show>
      </main>

      <ClaudePanel />
      <StatusBar />
    </div>
  );
}
