// Vue Extensions : extensions installées (activer, désactiver, désinstaller, choisir un thème),
// extensions recommandées par le projet, catalogue Atlas et recherche sur Open VSX. Un clic sur
// une extension ouvre sa fiche ; on n'installe que depuis la fiche, après avoir vu ses détails.
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import {
  busy,
  claudePluginOf,
  contributions,
  type InstalledExtension,
  installed,
  installFromFile,
  installFromOpenVsx,
  appVersion,
  extensionIndex,
  indexError,
  indexUpdates,
  installFromIndex,
  loadExtensionIndex,
  loadOpenVsxUpdates,
  openVsxUpdates,
  loadExtensions,
  loadRecommendations,
  recommendations,
  searchOpenVsx,
  chooseActivation,
  uninstallExtension,
  grantPermissions,
} from "../lib/extensions";
import { claudeSummary, EXT_CATEGORIES, type ExtCategory, type IndexExtension, indexCategories, latestCompatible, manifestCategories, matchesFilter, type RemoteExtension } from "../lib/extensionsLogic";
import { type DetailTarget, ExtensionDetail } from "./ExtensionDetail";
import { t as tx } from "../lib/i18n";
import { settings, updateSetting } from "../lib/settings";
import { setPreviewTheme } from "../lib/theme";
import { openPick, sidebarView, sidebarVisible } from "../lib/ui";
import { workspace } from "../lib/workspace";
import { notifyError } from "../lib/notify";
import { Download, PackagePlus, Palette, Power, Puzzle, RefreshCw, Shapes, ShieldCheck, Sparkles, Trash2 } from "./Icons";

const ICON = { size: 14, "stroke-width": 1.75 };

/** Extension du catalogue Atlas, non installée ; un clic ouvre sa fiche. */
function CatalogItem(props: { entry: IndexExtension; onOpen: () => void }) {
  const e = props.entry;
  const latest = () => latestCompatible(e, appVersion());
  return (
    <RemoteItem
      id={e.id}
      name={e.displayName}
      description={e.description}
      version={latest()?.version ?? e.versions[0].version}
      meta={[e.publisher, ...e.categories, e.claude ? claudeSummary(e.claude) : ""].filter(Boolean).join(" · ")}
      unavailable={!latest()}
      note={tx("demande Atlas {version}", { version: e.versions[0].engine ?? "?" })}
      onOpen={props.onOpen}
    />
  );
}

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

/** Ce que le plugin Claude Code de l'extension ajoute : commandes, agents, compétences, MCP, hooks. */
async function showClaudePlugin(e: InstalledExtension) {
  try {
    const p = await claudePluginOf(e);
    const items = [
      ...p.commands.map((c) => ({ id: `c:${c}`, label: `/${p.name}:${c}`, detail: tx("commande") })),
      ...p.agents.map((a) => ({ id: `a:${a}`, label: a, detail: tx("agent") })),
      ...p.skills.map((s) => ({ id: `s:${s}`, label: s, detail: tx("compétence") })),
      ...p.mcpServers.map((s) => ({ id: `m:${s.name}`, label: s.name, detail: tx("serveur MCP · {cible}", { cible: s.target }) })),
      ...p.hooks.map((h) => ({ id: `h:${h}`, label: h, detail: tx("hook") })),
      ...p.programs.map((x) => ({ id: `p:${x}`, label: x, detail: tx("programme") })),
    ];
    openPick({ placeholder: tx("Plugin Claude Code « {nom} » (prochaine conversation)", { nom: p.name }), items, onAccept: () => {} });
  } catch (err) {
    notifyError(tx("Plugin Claude Code illisible : {erreur}", { erreur: String(err) }));
  }
}

function ExtensionItem(props: { ext: InstalledExtension; onOpen: () => void }) {
  const e = () => props.ext;
  const state = () =>
    e().blocked
      ? tx("bloquée : {raison}", { raison: e().blocked! })
      : { enabled: null, disabled: tx("désactivée"), projectDisabled: tx("désactivée dans ce projet"), projectEnabled: tx("activée dans ce projet") }[e().activation];
  const themeActive = () => e().themes.some((t) => t.id === settings["workbench.colorTheme"]);
  return (
    <li
      class="ext-item clickable"
      classList={{ disabled: !e().enabled || !!e().blocked }}
      onClick={(ev) => !(ev.target as HTMLElement).closest("button") && props.onOpen()}
      title={[`${e().displayName} (${e().id})`, e().description, tx("Cliquer pour voir la fiche")].filter(Boolean).join("\n")}
    >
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
        <Show when={e().enabled && e().blocked === "droits non accordés"}>
          <button class="ext-grant" title={tx("Accorder les droits demandés par l'extension")} disabled={busy() === e().id} onClick={() => void grantPermissions(e())}>
            <ShieldCheck {...ICON} />
          </button>
        </Show>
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
        <Show when={e().claudePlugin}>
          <button title={tx("Contenu du plugin Claude Code")} onClick={() => void showClaudePlugin(e())}>
            <Sparkles {...ICON} />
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

/** Extension non installée (catalogue, Open VSX, recommandation) ou mise à jour : un clic ouvre
 * sa fiche, seul endroit d'où l'on installe. Une mise à jour garde son bouton (`onInstall`). */
function RemoteItem(props: { id: string; name: string; description?: string; version?: string; meta: string; unavailable?: boolean; note?: string; label?: string; installTitle?: string; onInstall?: () => void; onOpen: () => void }) {
  return (
    <li class="ext-item clickable" onClick={(e) => !(e.target as HTMLElement).closest("button") && props.onOpen()} title={[`${props.name} (${props.id})`, props.description, tx("Cliquer pour voir la fiche")].filter(Boolean).join("\n")}>
      <div class="ext-icon">
        <Puzzle size={20} stroke-width={1.5} />
      </div>
      <div class="ext-body">
        <div class="ext-title">
          <span class="ext-name">{props.name}</span>
        </div>
        <Show when={props.description}>
          <div class="ext-description">{props.description}</div>
        </Show>
        <div class="ext-footer">
          <div class="ext-meta">
            <Show when={props.version}>
              <span class="ext-version">{props.version}</span>
            </Show>
            {props.meta}
            <Show when={props.unavailable}> · {props.note ?? tx("introuvable sur Open VSX")}</Show>
          </div>
          <Show when={props.onInstall}>
            <button class="ext-install" disabled={busy() === props.id || props.unavailable} title={props.installTitle} onClick={() => props.onInstall!()}>
              <Download size={12} />
              <span>{busy() === props.id ? tx("Installation…") : props.label}</span>
            </button>
          </Show>
        </div>
      </div>
    </li>
  );
}

const compact = () => new Intl.NumberFormat(settings["workbench.language"], { notation: "compact", maximumFractionDigits: 1 });

export function ExtensionsView() {
  const [filter, setFilter] = createSignal("");
  // Catégorie choisie : filtre la liste, et la recherche Open VSX quand la catégorie y existe.
  const [category, setCategory] = createSignal<ExtCategory | null>(null);
  const vsxCategory = () => EXT_CATEGORIES.find((c) => c.id === category())?.openVsx ?? null;
  const inCategory = (cats: ExtCategory[]) => !category() || cats.includes(category()!);
  // Fiche ouverte : extension du catalogue, d'Open VSX ou installée.
  const [selected, setSelected] = createSignal<DetailTarget | null>(null);
  const visible = () => sidebarVisible() && sidebarView() === "extensions";
  createEffect(
    on([visible, workspace], ([v, root]) => {
      if (v) void loadExtensions().then(() => loadRecommendations(root));
      if (v) void loadExtensionIndex();
    }),
  );
  const shown = () => installed().filter((e) => matchesFilter(e, filter()) && inCategory(manifestCategories(e)));

  // Recherche sur Open VSX, 400 ms après la dernière frappe ; une réponse dépassée est ignorée.
  const [results, setResults] = createSignal<RemoteExtension[]>([]);
  const [total, setTotal] = createSignal(0);
  const [searching, setSearching] = createSignal(false);
  const [searchError, setSearchError] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;
  const search = async (query: string, offset: number) => {
    const n = ++seq;
    setSearching(true);
    setSearchError(null);
    try {
      const r = await searchOpenVsx(query, offset, vsxCategory());
      if (n !== seq) return;
      setResults(offset ? [...results(), ...r.items] : r.items);
      setTotal(r.total);
    } catch (e) {
      if (n === seq) setSearchError(String(e));
    } finally {
      if (n === seq) setSearching(false);
    }
  };
  // Open VSX : avec un texte d'au moins 2 caractères, ou pour parcourir une catégorie qui y existe.
  const searchable = () => filter().trim().length >= 2 || (!filter().trim() && !!vsxCategory());
  createEffect(
    on([filter, category], ([q]) => {
      clearTimeout(timer);
      const query = q.trim();
      if (!searchable() || (category() && !vsxCategory())) {
        seq++;
        setResults([]);
        setTotal(0);
        setSearching(false);
        setSearchError(null);
        return;
      }
      timer = setTimeout(() => void search(query, 0), query ? 400 : 0);
    }),
  );
  onCleanup(() => clearTimeout(timer));
  const remote = () => results().filter((r) => !installed().some((e) => e.id === r.id.toLowerCase()));
  // Catalogue Atlas (index Git) : extensions non installées, filtrées comme la liste ; celles qui
  // apportent des serveurs MCP ou des compétences à Claude Code ont leur propre section.
  const available = () =>
    extensionIndex().filter(
      (e) => !installed().some((i) => i.id === e.id) && inCategory(indexCategories(e)) && matchesFilter({ id: e.id, displayName: e.displayName, description: [e.description, e.claude ? claudeSummary(e.claude) : ""].join(" "), publisher: e.publisher }, filter()),
    );
  const catalog = () => available().filter((e) => !e.claude);
  const forClaude = () => available().filter((e) => e.claude);
  // Recommandations : leur catégorie n'est pas connue, elles s'effacent devant un filtre de catégorie.
  const missing = () =>
    recommendations().filter(
      (r) => !category() && !installed().some((e) => e.id === r.id) && matchesFilter({ id: r.id, displayName: r.info?.displayName ?? "", description: r.info?.description ?? "", publisher: "" }, filter()),
    );

  return (
    <div class="extensions-view">
      <div class="sidebar-header">
        <span>{tx("Extensions")}</span>
        <div class="sidebar-actions">
          <button title={tx("Installer depuis un fichier (.atlasx, .vsix)…")} onClick={() => void installFromFile()}>
            <PackagePlus {...ICON} />
          </button>
          <button title={tx("Relire les extensions")} onClick={() => void Promise.all([loadExtensions().then(() => Promise.all([loadRecommendations(workspace()), loadOpenVsxUpdates(true)])), loadExtensionIndex(true)])}>
            <RefreshCw {...ICON} />
          </button>
        </div>
      </div>
      <Show when={selected()} keyed>
        {(target) => <ExtensionDetail target={target} onBack={() => setSelected(null)} />}
      </Show>
      <Show when={!selected()}>
      <input class="outline-filter" placeholder={tx("Filtrer, ou chercher sur Open VSX")} value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
      <div class="ext-categories" role="group" aria-label={tx("Catégories")}>
        <button classList={{ on: !category() }} aria-pressed={!category()} onClick={() => setCategory(null)}>
          {tx("Toutes")}
        </button>
        <For each={EXT_CATEGORIES}>
          {(c) => (
            <button classList={{ on: category() === c.id }} aria-pressed={category() === c.id} title={c.openVsx ? tx("Aussi les plus téléchargées sur Open VSX") : tx("Seulement les extensions Atlas")} onClick={() => setCategory(category() === c.id ? null : c.id)}>
              {tx(c.label)}
            </button>
          )}
        </For>
      </div>

      <Show when={missing().length}>
        <h3 class="ext-section">{tx("Recommandées pour ce projet")}</h3>
        <ul class="ext-list">
          <For each={missing()}>
            {(r) => (
              <RemoteItem
                id={r.id}
                name={r.info?.displayName ?? r.id}
                description={r.info?.description}
                version={r.info?.version}
                meta={r.id}
                unavailable={r.info === null}
                onOpen={() => setSelected({ kind: "openvsx", id: r.id, name: r.info?.displayName })}
              />
            )}
          </For>
        </ul>
      </Show>

      <Show when={indexUpdates().length + openVsxUpdates().length}>
        <h3 class="ext-section">
          {tx("Mises à jour")} <span class="ext-count">{indexUpdates().length + openVsxUpdates().length}</span>
        </h3>
        <ul class="ext-list">
          <For each={indexUpdates().filter((u) => inCategory(manifestCategories(u.ext)))}>
            {(u) => (
              <RemoteItem
                id={u.ext.id}
                name={u.ext.displayName}
                description={u.entry.description}
                version={u.version}
                meta={tx("installée : {version}", { version: u.ext.version })}
                label={tx("Mettre à jour")}
                installTitle={tx("Télécharger {version} depuis le catalogue Atlas (somme SHA-256 vérifiée)", { version: u.version })}
                onInstall={() => void installFromIndex(u.ext.id, u.version)}
                onOpen={() => setSelected({ kind: "index", entry: u.entry })}
              />
            )}
          </For>
          <For each={openVsxUpdates().filter((u) => inCategory(manifestCategories(u.ext)))}>
            {(u) => (
              <RemoteItem
                id={u.ext.id}
                name={u.ext.displayName}
                description={u.ext.description}
                version={u.version}
                meta={tx("installée : {version}", { version: u.ext.version })}
                label={tx("Mettre à jour")}
                installTitle={tx("Télécharger {version} depuis Open VSX", { version: u.version })}
                onInstall={() => void installFromOpenVsx(u.ext.id)}
                onOpen={() => setSelected({ kind: "openvsx", id: u.ext.id, name: u.ext.displayName })}
              />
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
          <For each={shown()}>{(e) => <ExtensionItem ext={e} onOpen={() => setSelected({ kind: "installed", id: e.id })} />}</For>
        </ul>
      </Show>

      <Show when={catalog().length || indexError()}>
        <h3 class="ext-section">
          {tx("Catalogue Atlas")} <span class="ext-count">{catalog().length}</span>
        </h3>
        <Show when={indexError()}>
          <p class="empty">{tx("Catalogue indisponible : {erreur}", { erreur: indexError()! })}</p>
        </Show>
        <ul class="ext-list">
          <For each={catalog()}>{(e) => <CatalogItem entry={e} onOpen={() => setSelected({ kind: "index", entry: e })} />}</For>
        </ul>
      </Show>

      <Show when={forClaude().length}>
        <h3 class="ext-section" title={tx("Serveurs MCP, compétences, commandes et agents de la communauté, ajoutés à Claude Code par une extension")}>
          {tx("Pour Claude Code")} <span class="ext-count">{forClaude().length}</span>
        </h3>
        <ul class="ext-list">
          <For each={forClaude()}>{(e) => <CatalogItem entry={e} onOpen={() => setSelected({ kind: "index", entry: e })} />}</For>
        </ul>
      </Show>

      <Show when={searchable() && (!category() || vsxCategory())}>
        <h3 class="ext-section">
          Open VSX <span class="ext-count">{total()}</span>
          <Show when={!filter().trim()}>
            {" "}· <span class="ext-section-note">{tx("les plus téléchargées")}</span>
          </Show>
        </h3>
        <Show when={searchError()}>
          <p class="empty">{tx("Recherche impossible : {erreur}", { erreur: searchError()! })}</p>
        </Show>
        <Show when={!searchError() && !searching() && !remote().length}>
          <p class="empty">{tx("Aucune autre extension trouvée.")}</p>
        </Show>
        <ul class="ext-list">
          <For each={remote()}>
            {(r) => (
              <RemoteItem
                id={r.id}
                name={r.displayName}
                description={r.description}
                version={r.version}
                meta={`${r.publisher}${r.verified ? " ✓" : ""} · ${tx("{n} téléchargements", { n: compact().format(r.downloads) })}`}
                onOpen={() => setSelected({ kind: "openvsx", id: r.id, name: r.displayName })}
              />
            )}
          </For>
        </ul>
        <Show when={searching()}>
          <p class="empty">{tx("Recherche sur Open VSX…")}</p>
        </Show>
        <Show when={!searching() && results().length < total()}>
          <button class="ext-more" onClick={() => void search(filter().trim(), results().length)}>
            {tx("Plus de résultats")}
          </button>
        </Show>
      </Show>
      </Show>
    </div>
  );
}
