import { onCleanup, onMount, Show } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ClaudePanel } from "./components/ClaudePanel";
import { ContextMenu } from "./components/ContextMenu";
import { CommandPalette } from "./components/CommandPalette";
import { Breadcrumbs } from "./components/Breadcrumbs";
import { DiffView } from "./components/DiffView";
import { SecondaryPane } from "./components/SecondaryPane";
import { Explorer } from "./components/Explorer";
import { SearchView } from "./components/SearchView";
import { SourceControl } from "./components/SourceControl";
import { InputBox } from "./components/InputBox";
import { ReferencesView } from "./components/ReferencesView";
import { DebugView } from "./components/DebugView";
import { debugStatus } from "./lib/debug";
import { references } from "./lib/lsp";
import { StatusBar } from "./components/StatusBar";
import { Tabs } from "./components/Tabs";
import { TerminalPanel } from "./components/TerminalPanel";
import { installShortcuts } from "./lib/commands";
import { startCreate } from "./lib/explorer";
import { repo } from "./lib/git";
import { pickFolder, rootEntries, startup } from "./lib/project";
import { claudeVisible, setPalette, showSidebar, sidebarView, sidebarVisible } from "./lib/ui";
import { confirmQuit, error, mountEditor, setError, tabs, workspace } from "./lib/workspace";

export function App() {
  let editorHost!: HTMLDivElement;

  onMount(() => {
    onCleanup(mountEditor(editorHost));
    onCleanup(installShortcuts());
    void startup();

    // Fermeture de la fenêtre : proposer d'enregistrer les modifications en cours.
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await confirmQuit())) event.preventDefault();
    });
    onCleanup(() => void unlisten.then((stop) => stop()));
  });

  const columns = () => `${sidebarVisible() ? "240px " : ""}1fr${claudeVisible() ? " 380px" : ""}`;

  return (
    <div class="app" style={{ "grid-template-columns": columns() }}>
      {/* Panneaux masqués en CSS, pas démontés : on garde conversation, résultats et dossiers dépliés. */}
      <nav class="sidebar" classList={{ hidden: !sidebarVisible() }}>
          <div class="sidebar-switch">
            <button classList={{ on: sidebarView() === "explorer" }} onClick={() => showSidebar("explorer")} title="Explorateur (Ctrl+Shift+E)">
              Fichiers
            </button>
            <button classList={{ on: sidebarView() === "search" }} onClick={() => showSidebar("search")} title="Rechercher (Ctrl+Shift+F)">
              Recherche
            </button>
            <button classList={{ on: sidebarView() === "git" }} onClick={() => showSidebar("git")} title="Contrôle de code source (Ctrl+Shift+G)">
              Git
              <Show when={repo()?.files.length}>
                <span class="badge">{repo()!.files.length}</span>
              </Show>
            </button>
            <button
              classList={{ on: sidebarView() === "debug", debugging: debugStatus() !== "inactive" }}
              onClick={() => showSidebar("debug")}
              title="Débogage (Ctrl+Shift+D)"
            >
              Débog.
            </button>
            <Show when={references()}>
              <button classList={{ on: sidebarView() === "refs" }} onClick={() => showSidebar("refs")} title="Références (Maj+F12)">
                Réf.
              </button>
            </Show>
          </div>
          <div class="sidebar-view" classList={{ hidden: sidebarView() !== "explorer" }}>
            <header class="sidebar-header">
              <span title={workspace() ?? ""}>{workspace()?.split(/[\\/]/).pop() ?? "Explorateur"}</span>
              <div class="sidebar-actions">
                <Show when={workspace()}>
                  <button onClick={() => startCreate("file", workspace()!)} title="Nouveau fichier (Ctrl+N)">
                    +F
                  </button>
                  <button onClick={() => startCreate("dir", workspace()!)} title="Nouveau dossier">
                    +D
                  </button>
                </Show>
                <button onClick={pickFolder} title="Ouvrir un dossier (Ctrl+O)">
                  Ouvrir…
                </button>
              </div>
            </header>
            <Explorer root={rootEntries()} />
          </div>
          <div class="sidebar-view" classList={{ hidden: sidebarView() !== "search" }}>
            <SearchView />
          </div>
          <div class="sidebar-view" classList={{ hidden: sidebarView() !== "git" }}>
            <SourceControl />
          </div>
          <div class="sidebar-view" classList={{ hidden: sidebarView() !== "debug" }}>
            <DebugView />
          </div>
          <div class="sidebar-view" classList={{ hidden: sidebarView() !== "refs" }}>
            <ReferencesView />
          </div>
      </nav>

      <main class="main">
        <Tabs />
        <Breadcrumbs />
        <Show when={error()}>
          {(msg) => (
            <div class="banner" onClick={() => setError(null)}>
              {msg()}
            </div>
          )}
        </Show>
        <div class="editor-area">
          <div class="editor" ref={editorHost} classList={{ empty: tabs.length === 0 }} />
          <SecondaryPane />
          <DiffView />
          <Show when={tabs.length === 0}>
            <div class="welcome">
              <h1>Lumen</h1>
              <p>
                <kbd>Ctrl+O</kbd> ouvrir un dossier · <kbd>Ctrl+P</kbd> ouvrir un fichier
              </p>
              <p>
                <kbd>Ctrl+Shift+P</kbd> commandes · <kbd>Ctrl+Shift+F</kbd> rechercher · <kbd>Ctrl+J</kbd> terminal
              </p>
              <button onClick={() => setPalette(">")}>Toutes les commandes</button>
            </div>
          </Show>
        </div>
        <TerminalPanel />
      </main>

      <div class="claude-slot" classList={{ hidden: !claudeVisible() }}>
        <ClaudePanel />
      </div>
      <StatusBar />
      <CommandPalette />
      <ContextMenu />
      <InputBox />
    </div>
  );
}
