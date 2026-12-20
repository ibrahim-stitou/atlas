// Barre d'activité verticale : une icône par vue de la barre latérale, Claude et réglages en bas.
import { type JSX, Show } from "solid-js";
import { commands } from "../lib/commands";
import { debugStatus } from "../lib/debug";
import { repo } from "../lib/git";
import { hierarchy } from "../lib/hierarchy";
import { references } from "../lib/lsp";
import { extensionViews } from "../lib/extensionHost";
import {
  claudeVisible,
  setClaudeVisible,
  type SidebarView,
  sidebarView,
  sidebarVisible,
  toggleSidebarView,
} from "../lib/ui";
import { Blocks, Bug, Files, FlaskConical, GitBranch, ListTree, Puzzle, Search, Settings, Sparkles, TextSearch } from "./Icons";
import { t } from "../lib/i18n";

const ICON = { size: 22, "stroke-width": 1.5 };

function Item(props: {
  view: SidebarView;
  title: string;
  icon: JSX.Element;
  badge?: number;
  extraClass?: Record<string, boolean>;
}) {
  return (
    <button
      class="activity-item"
      classList={{ on: sidebarVisible() && sidebarView() === props.view, ...props.extraClass }}
      title={t(props.title)}
      aria-label={t(props.title)}
      aria-pressed={sidebarVisible() && sidebarView() === props.view}
      onClick={() => toggleSidebarView(props.view)}
    >
      {props.icon}
      <Show when={props.badge}>
        <span class="activity-badge">{props.badge! > 99 ? "99+" : props.badge}</span>
      </Show>
    </button>
  );
}

export function ActivityBar() {
  const openSettings = () => commands.find((c) => c.id === "settings.open")?.run();
  return (
    <nav class="activity-bar" aria-label={t("Vues")}>
      <Item view="explorer" title="Explorateur (Ctrl+Shift+E)" icon={<Files {...ICON} />} />
      <Item view="search" title="Rechercher (Ctrl+Shift+F)" icon={<Search {...ICON} />} />
      <Item
        view="git"
        title="Contrôle de code source (Ctrl+Shift+G)"
        icon={<GitBranch {...ICON} />}
        badge={repo()?.files.length}
      />
      <Item
        view="debug"
        title="Débogage (Ctrl+Shift+D)"
        icon={<Bug {...ICON} />}
        extraClass={{ debugging: debugStatus() !== "inactive" }}
      />
      <Item view="tests" title="Tests" icon={<FlaskConical {...ICON} />} />
      <Item view="outline" title="Structure du fichier (Ctrl+Shift+U)" icon={<ListTree {...ICON} />} />
      <Item view="extensions" title="Extensions (Ctrl+Shift+X)" icon={<Puzzle {...ICON} />} />
      <Show when={extensionViews().length}>
        <Item view="extViews" title="Vues des extensions" icon={<Blocks {...ICON} />} />
      </Show>
      <Show when={references() || hierarchy()}>
        <Item view="refs" title="Résultats : références et hiérarchies" icon={<TextSearch {...ICON} />} />
      </Show>
      <div class="activity-spacer" />
      <button
        class="activity-item"
        classList={{ on: claudeVisible() }}
        title="Claude (Ctrl+Shift+C)"
        aria-label="Claude"
        aria-pressed={claudeVisible()}
        onClick={() => setClaudeVisible(!claudeVisible())}
      >
        <Sparkles {...ICON} />
      </button>
      <button class="activity-item" title={t("Paramètres (Ctrl+,)")} aria-label={t("Paramètres")} onClick={openSettings}>
        <Settings {...ICON} />
      </button>
    </nav>
  );
}
