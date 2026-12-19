// Vue Extensions : extensions installées (activer, désactiver, désinstaller, choisir un thème)
// et extensions recommandées par le projet, installables depuis Open VSX.
import { createEffect, createSignal, For, on, Show } from "solid-js";
import {
  busy,
  contributions,
  type InstalledExtension,
  installed,
  installFromFile,
  installFromOpenVsx,
  loadExtensions,
  loadRecommendations,
  recommendations,
  chooseActivation,
  uninstallExtension,
} from "../lib/extensions";
import { matchesFilter } from "../lib/extensionsLogic";
import { t as tx } from "../lib/i18n";
import { settings, updateSetting } from "../lib/settings";
import { setPreviewTheme } from "../lib/theme";
import { openPick, sidebarView, sidebarVisible } from "../lib/ui";
import { workspace } from "../lib/workspace";
import { Download, PackagePlus, Palette, Power, Puzzle, RefreshCw, Shapes, Trash2 } from "./Icons";

const ICON = { size: 14, "stroke-width": 1.75 };

/** Un seul thème : appliqué ; plusieurs : choix dans la palette, essayés au survol. */
function pickTheme(e: InstalledExtension) {
  if (e.themes.length === 1) return void updateSetting("workbench.colorTheme", e.themes[0].id);
  openPick({
    placeholder: tx("Thèmes de {nom} (flèches pour essayer)", { nom: e.displayName }),
    current: settings["workbench.colorTheme"],
    items: e.themes.map((t) => ({ id: t.id, label: t.label, detail: t.dark ? tx("sombre") : tx("clair") })),
    onHighlight: (id) => setPreviewTheme(id),
    onAccept: (id) => {
      setPreviewTheme(null);
      void updateSetting("workbench.colorTheme", id);
    },
    onCancel: () => setPreviewTheme(null),
  });
}

function ExtensionItem(props: { ext: InstalledExtension }) {
  const e = () => props.ext;
  const state = () =>
    e().blocked
      ? tx("bloquée : {raison}", { raison: e().blocked! })
      : { enabled: null, disabled: tx("désactivée"), projectDisabled: tx("désactivée dans ce projet"), projectEnabled: tx("activée dans ce projet") }[e().activation];
  const themeActive = () => e().themes.some((t) => t.id === settings["workbench.colorTheme"]);
  return (
    <li class="ext-item" classList={{ disabled: !e().enabled || !!e().blocked }} title={[`${e().displayName} (${e().id})`, e().description].filter(Boolean).join("\n")}>
      <div class="ext-icon">
        <Puzzle size={20} stroke-width={1.5} />
      </div>
      <div class="ext-body">
        <div class="ext-title">
          <span class="ext-name">{e().displayName}</span>
        </div>
        <Show when={e().description}>
          <div class="ext-description">{e().description}</div>
        </Show>
        <div class="ext-meta">
          <span class="ext-version">{e().version}</span>
          <Show when={e().kind === "vsix"}>
            <span class="ext-badge">VS Code</span>
          </Show>
          {e().publisher || e().id} · {contributions(e())}
          <Show when={state()}>
            {" "}· <span class="ext-state">{state()}</span>
          </Show>
        </div>
        <Show when={e().unsupported.length}>
          <div class="ext-unsupported">{tx("Pas encore pris en charge : {liste}", { liste: e().unsupported.join(", ") })}</div>
        </Show>
      </div>
      <div class="ext-actions">
        <Show when={e().enabled && !e().blocked && e().themes.length}>
          <button
            classList={{ active: themeActive() }}
            title={e().themes.length > 1 ? tx("Choisir un thème de l'extension") : tx("Appliquer le thème {nom}", { nom: e().themes[0].label })}
            onClick={() => pickTheme(e())}
          >
            <Palette {...ICON} />
          </button>
        </Show>
        <Show when={e().enabled && !e().blocked && e().iconThemes.length}>
          <button
            classList={{ active: e().iconThemes.some((t) => t.id === settings["workbench.iconTheme"]) }}
            title={tx("Appliquer le thème d'icônes {nom}", { nom: e().iconThemes[0].label })}
            onClick={() => void updateSetting("workbench.iconTheme", e().iconThemes[0].id as `ext:${string}`)}
          >
            <Shapes {...ICON} />
          </button>
        </Show>
        <button
          classList={{ active: e().enabled }}
          title={workspace() ? tx("Activer ou désactiver, dans ce projet ou partout") : e().enabled ? tx("Désactiver") : tx("Activer")}
          aria-pressed={e().enabled}
          disabled={busy() === e().id}
          onClick={() => chooseActivation(e())}
        >
          <Power {...ICON} />
        </button>
        <button title={tx("Désinstaller")} disabled={busy() === e().id} onClick={() => void uninstallExtension(e())}>
          <Trash2 {...ICON} />
        </button>
      </div>
    </li>
  );
}

export function ExtensionsView() {
  const [filter, setFilter] = createSignal("");
  const visible = () => sidebarVisible() && sidebarView() === "extensions";
  createEffect(
    on([visible, workspace], ([v, root]) => {
      if (v) void loadExtensions().then(() => loadRecommendations(root));
    }),
  );
  const shown = () => installed().filter((e) => matchesFilter(e, filter()));
  const missing = () =>
    recommendations().filter(
      (r) => !installed().some((e) => e.id === r.id) && matchesFilter({ id: r.id, displayName: r.info?.displayName ?? "", description: r.info?.description ?? "", publisher: "" }, filter()),
    );

  return (
    <div class="extensions-view">
      <div class="sidebar-header">
        <span>{tx("Extensions")}</span>
        <div class="sidebar-actions">
          <button title={tx("Installer depuis un fichier (.atlasx, .vsix)…")} onClick={() => void installFromFile()}>
            <PackagePlus {...ICON} />
          </button>
          <button title={tx("Relire les extensions")} onClick={() => void loadExtensions().then(() => loadRecommendations(workspace()))}>
            <RefreshCw {...ICON} />
          </button>
        </div>
      </div>
      <input class="outline-filter" placeholder={tx("Filtrer les extensions")} value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />

      <Show when={missing().length}>
        <h3 class="ext-section">{tx("Recommandées pour ce projet")}</h3>
        <ul class="ext-list">
          <For each={missing()}>
            {(r) => (
              <li class="ext-item" title={r.id}>
                <div class="ext-icon">
                  <Puzzle size={20} stroke-width={1.5} />
                </div>
                <div class="ext-body">
                  <div class="ext-title">
                    <span class="ext-name">{r.info?.displayName ?? r.id}</span>
                  </div>
                  <Show when={r.info?.description}>
                    <div class="ext-description">{r.info!.description}</div>
                  </Show>
                  <div class="ext-meta">
                    <Show when={r.info?.version}>
                      <span class="ext-version">{r.info!.version}</span>
                    </Show>
                    {r.id}
                    <Show when={r.info === null}> · {tx("introuvable sur Open VSX")}</Show>
                  </div>
                </div>
                <div class="ext-actions">
                  <button class="ext-install" disabled={busy() === r.id || r.info === null} title={tx("Installer depuis Open VSX")} onClick={() => void installFromOpenVsx(r.id)}>
                    <Download {...ICON} />
                    <span>{busy() === r.id ? tx("Installation…") : tx("Installer")}</span>
                  </button>
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <h3 class="ext-section">
        {tx("Installées")} <span class="ext-count">{installed().length}</span>
      </h3>
      <Show
        when={shown().length}
        fallback={
          <p class="empty">
            {installed().length ? tx("Aucune extension ne correspond au filtre.") : tx("Aucune extension installée. Installez un paquet .atlasx, ou une extension VS Code (.vsix) : thèmes, snippets, langages et grammaires TextMate sont pris en charge.")}
          </p>
        }
      >
        <ul class="ext-list">
          <For each={shown()}>{(e) => <ExtensionItem ext={e} />}</For>
        </ul>
      </Show>
    </div>
  );
}
