// Barre d'activité verticale : une icône par vue de la barre latérale, Claude et réglages en bas.
import { type JSX, Show } from "solid-js";
import { commands } from "../lib/commands";
import { debugStatus } from "../lib/debug";
import { repo } from "../lib/git";
import { references } from "../lib/lsp";
import {
  claudeVisible,
  setClaudeVisible,
  type SidebarView,
  sidebarView,
  sidebarVisible,
  toggleSidebarView,
} from "../lib/ui";
import { Bug, Files, GitBranch, ListTree, Search, Settings, Sparkles } from "./Icons";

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
      title={props.title}
      aria-label={props.title}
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
    <nav class="activity-bar" aria-label="Vues">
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
      <Show when={references()}>
        <Item view="refs" title="Références (Maj+F12)" icon={<ListTree {...ICON} />} />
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
      <button class="activity-item" title="Paramètres (Ctrl+,)" aria-label="Paramètres" onClick={openSettings}>
        <Settings {...ICON} />
      </button>
    </nav>
  );
}
