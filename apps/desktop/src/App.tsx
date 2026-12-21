import { t } from "./lib/i18n";
import { createEffect, on, onCleanup, onMount, Show } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ActivityBar } from "./components/ActivityBar";
import { ClaudePanel } from "./components/ClaudePanel";
import { NotificationCenter, Toasts } from "./components/Notifications";
import { Sash } from "./components/Sash";
import { FilePlus, FolderInput, FolderPlus } from "./components/Icons";
import { ContextMenu } from "./components/ContextMenu";
import { CommandPalette } from "./components/CommandPalette";
import { Breadcrumbs } from "./components/Breadcrumbs";
import { DiffView } from "./components/DiffView";
import { MergeEditor } from "./components/MergeEditor";
import { GitLogView } from "./components/GitLogView";
import { PullRequestsView } from "./components/PullRequestsView";
import { SecondaryPane } from "./components/SecondaryPane";
import { SettingsView } from "./components/SettingsView";
import { Explorer } from "./components/Explorer";
import { SearchView } from "./components/SearchView";
import { SourceControl } from "./components/SourceControl";
import { InputBox } from "./components/InputBox";
import { KeyCapture } from "./components/KeyCapture";
import { ReferencesView } from "./components/ReferencesView";
import { ExtensionViewsView } from "./components/ExtensionViewsView";
import { HierarchyView } from "./components/HierarchyView";
import { OutlineView } from "./components/OutlineView";
import { TestsView } from "./components/TestsView";
import { ExtensionsView } from "./components/ExtensionsView";
import { hierarchy } from "./lib/hierarchy";
import { DebugView } from "./components/DebugView";
import { StatusBar } from "./components/StatusBar";
import { Tabs } from "./components/Tabs";
import { DebugToolbar } from "./components/DebugToolbar";
import { McpSheet } from "./components/McpSheet";
import { SessionSheet } from "./components/SessionSheet";
import { ProjectStats } from "./components/ProjectStats";
import { HelpSheet } from "./components/HelpSheet";
import { customTitleBar, TitleBar } from "./components/TitleBar";
import { Welcome } from "./components/Welcome";
import { FileViewer } from "./components/FileViewer";
import { markUiReady } from "./lib/perf";
import { BottomPanel } from "./components/BottomPanel";
import { applyKeybindings, installShortcuts } from "./lib/commands";
import { settings } from "./lib/settings";
import { installTabSwitcher } from "./lib/tabSwitcher";
import { TabSwitcher } from "./components/TabSwitcher";
import { revealInExplorer, startCreate } from "./lib/explorer";
import { pickFolder, rootEntries, startup } from "./lib/project";
import {
  CLAUDE,
  claudeVisible,
  claudeWidth,
  setClaudeWidth,
  setSidebarWidth,
  SIDEBAR,
  sidebarView,
  sidebarVisible,
  sidebarWidth,
  zen,
} from "./lib/ui";
import { activePath, activeViewer, confirmQuit, mountEditor, tabs, workspace } from "./lib/workspace";
import { windowTitle } from "./lib/windowTitleLogic";

export function App() {
  let editorHost!: HTMLDivElement;

  // Titre de la fenêtre (barre des tâches, Alt+Tab) : fichier actif, projet, modifications.
  // L'explorateur suit le fichier actif.
  createEffect(on(activePath, (p) => p && settings["explorer.autoReveal"] && revealInExplorer(p, false)));
  // Raccourcis personnalisés : relus à chaque modification des paramètres.
  createEffect(() => applyKeybindings({ ...settings["keyboard.shortcuts"] }));
  createEffect(() => {
    const path = activePath();
    const dirty = tabs.find((t) => t.path === path)?.dirty ?? false;
    const title = windowTitle(path, workspace(), dirty);
    document.title = title;
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title)).catch(() => {});
  });

  // Cadre de Windows retiré pour la barre d'Atlas, rétabli avec le réglage « Système ».
  createEffect(() => {
    const custom = customTitleBar();
    if (/win/i.test(navigator.platform)) void getCurrentWindow().setDecorations(!custom).catch(() => {});
  });

  onMount(() => {
    onCleanup(mountEditor(editorHost));
    onCleanup(installShortcuts());
    onCleanup(installTabSwitcher());
    void startup();
    void markUiReady();

    // Fermeture de la fenêtre : proposer d'enregistrer les modifications en cours.
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await confirmQuit())) event.preventDefault();
    });
    onCleanup(() => void unlisten.then((stop) => stop()));
  });

  const columns = () =>
    `${zen() ? "0px" : "48px"} ${sidebarVisible() ? `${sidebarWidth()}px ` : ""}minmax(0, 1fr)${claudeVisible() ? ` ${claudeWidth()}px` : ""}`;

  return (
    <div class="window-frame">
      <Show when={customTitleBar()}>
        <TitleBar />
      </Show>
      <div class="app" classList={{ zen: zen() }} style={{ "grid-template-columns": columns() }}>
        <ActivityBar />
        {/* Panneaux masqués en CSS, pas démontés : on garde conversation, résultats et dossiers dépliés. */}
        <nav class="sidebar" aria-label={t("Barre latérale")} classList={{ hidden: !sidebarVisible() }}>
            <div class="sidebar-view" classList={{ hidden: sidebarView() !== "explorer" }}>
              <header class="sidebar-header">
                <span title={workspace() ?? ""}>{workspace()?.split(/[\\/]/).pop() ?? "Explorateur"}</span>
                <div class="sidebar-actions">
                  <Show when={workspace()}>
                    <button class="icon-button" onClick={() => startCreate("file", workspace()!)} title="Nouveau fichier (Ctrl+N)" aria-label="Nouveau fichier">
                      <FilePlus size={16} />
                    </button>
                    <button class="icon-button" onClick={() => startCreate("dir", workspace()!)} title="Nouveau dossier" aria-label="Nouveau dossier">
                      <FolderPlus size={16} />
                    </button>
                  </Show>
                  <button class="icon-button" onClick={pickFolder} title="Ouvrir un dossier (Ctrl+O)" aria-label="Ouvrir un dossier">
                    <FolderInput size={16} />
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
            <div class="sidebar-view" classList={{ hidden: sidebarView() !== "outline" }}>
              <OutlineView />
            </div>
            <div class="sidebar-view" classList={{ hidden: sidebarView() !== "tests" }}>
              <TestsView />
            </div>
            <div class="sidebar-view" classList={{ hidden: sidebarView() !== "extensions" }}>
              <ExtensionsView />
            </div>
            <div class="sidebar-view" classList={{ hidden: sidebarView() !== "extViews" }}>
              <ExtensionViewsView />
            </div>
            <div class="sidebar-view" classList={{ hidden: sidebarView() !== "refs" }}>
              <Show when={hierarchy()} fallback={<ReferencesView />}>
                <HierarchyView />
              </Show>
            </div>
            <Sash panel={SIDEBAR} edge="right" size={sidebarWidth} setSize={setSidebarWidth} />
        </nav>

        <main class="main" aria-label={t("Éditeur")}>
          <Tabs />
          <Breadcrumbs />
          <div class="editor-area">
            <DebugToolbar />
            <div class="editor" ref={editorHost} classList={{ empty: tabs.length === 0 || !!activeViewer() }} />
            <FileViewer />
            <SecondaryPane />
            <DiffView />
            <GitLogView />
            <PullRequestsView />
            <MergeEditor />
            <SettingsView />
            <Show when={tabs.length === 0}>
              <Welcome />
            </Show>
          </div>
          <BottomPanel />
        </main>

        <div class="claude-slot" role="complementary" aria-label="Claude" classList={{ hidden: !claudeVisible() }}>
          <Sash panel={CLAUDE} edge="left" size={claudeWidth} setSize={setClaudeWidth} />
          <ClaudePanel />
        </div>
        <StatusBar />
        <TabSwitcher />
        <CommandPalette />
        <ContextMenu />
        <InputBox />
        <KeyCapture />
        <SessionSheet />
        <ProjectStats />
        <HelpSheet />
        <McpSheet />
        <Toasts />
        <NotificationCenter />
      </div>
    </div>
  );
}
