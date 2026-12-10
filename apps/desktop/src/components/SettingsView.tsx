// Écran Paramètres : par-dessus l'éditeur, catégories à gauche, recherche, contrôles typés.
// Chaque changement est appliqué tout de suite et écrit dans settings.json (commentaires gardés).
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js";
import { DEFAULTS, settings, type Settings, updateSetting } from "../lib/settings";
import { CATEGORIES, type CategoryId, isModified, searchSettings, type SettingSpec } from "../lib/settingsSchema";
import { previewTheme, setPreviewTheme } from "../lib/theme";
import { ICON_THEMES, type IconThemeId, SYSTEM_THEME, THEMES, type ColorTheme } from "../lib/themes";
import { setSettingsView, settingsView } from "../lib/ui";
import { activePath, openSettingsFile, setError } from "../lib/workspace";
import { FileIcon, FolderIcon, RotateCcw, Search, X } from "./Icons";
import { t as tr } from "../lib/i18n";

const save = <K extends keyof Settings>(key: K, value: Settings[K]) =>
  updateSetting(key, value).catch((e) => setError(`Paramètre non enregistré : ${e}`));

export function SettingsView() {
  const [query, setQuery] = createSignal("");
  const [category, setCategory] = createSignal<CategoryId>("appearance");
  let input!: HTMLInputElement;
  let body!: HTMLDivElement;

  const close = () => setSettingsView(null);

  createEffect(
    on(settingsView, (view) => {
      if (!view) return setPreviewTheme(null);
      setQuery(view.query);
      queueMicrotask(() => input?.focus());
    }),
  );
  // Un fichier activé (onglet, palette, explorateur) reprend la place de l'écran.
  createEffect(on(activePath, () => close(), { defer: true }));

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && settingsView()) {
      e.preventDefault();
      if (query()) setQuery("");
      else close();
    }
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  const found = createMemo(() => searchSettings(query()));
  const visible = createMemo(() => (query().trim() ? found() : found().filter((s) => s.category === category())));
  const countIn = (id: CategoryId) => found().filter((s) => s.category === id).length;

  const showCategory = (id: CategoryId) => {
    setQuery("");
    setCategory(id);
    body.scrollTop = 0;
  };

  return (
    <Show when={settingsView()}>
      <div class="settings-view">
        <header class="settings-header">
          <h2>{tr("Paramètres")}</h2>
          <label class="settings-search">
            <Search size={14} />
            <input
              ref={input}
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder={tr("Rechercher un paramètre")}
              spellcheck={false}
            />
          </label>
          <button class="link-button" onClick={() => void openSettingsFile()} title="Ouvrir le fichier des paramètres">
            {tr("Ouvrir settings.json")}
          </button>
          <button class="icon-button" onClick={close} title={tr("Fermer (Échap)")}>
            <X size={16} />
          </button>
        </header>
        <div class="settings-main">
          <nav class="settings-nav">
            <For each={CATEGORIES}>
              {(c) => (
                <button
                  classList={{ active: !query().trim() && category() === c.id, empty: !!query().trim() && countIn(c.id) === 0 }}
                  onClick={() => showCategory(c.id)}
                >
                  <span>{tr(c.label)}</span>
                  <Show when={query().trim() && countIn(c.id)}>
                    <span class="count">{countIn(c.id)}</span>
                  </Show>
                </button>
              )}
            </For>
          </nav>
          <div class="settings-body" ref={body}>
            <Show when={!query().trim() && category() === "appearance"}>
              <ThemeGallery />
              <IconThemeGallery />
            </Show>
            <Show when={query().trim() && visible().length === 0}>
              <p class="settings-empty">Aucun paramètre ne correspond à « {query()} ».</p>
            </Show>
            <For each={visible()}>{(spec) => <SettingRow spec={spec} />}</For>
          </div>
        </div>
      </div>
    </Show>
  );
}

function SettingRow(props: { spec: SettingSpec }) {
  const key = () => props.spec.key;
  const value = () => settings[key()];
  const modified = () => isModified(key(), value());
  const reset = () => save(key(), DEFAULTS[key()] as never);

  return (
    <div class="setting" classList={{ modified: modified() }} data-key={key()}>
      <div class="setting-text">
        <div class="setting-label">
          {tr(props.spec.label)}
          <Show when={modified()}>
            <button class="setting-reset" title={tr("Rétablir la valeur par défaut")} onClick={reset}>
              <RotateCcw size={12} />
            </button>
          </Show>
        </div>
        <div class="setting-description">{tr(props.spec.description)}</div>
        <div class="setting-key">{key()}</div>
      </div>
      <div class="setting-control">
        <Control spec={props.spec} />
      </div>
    </div>
  );
}

function Control(props: { spec: SettingSpec }) {
  const key = () => props.spec.key;
  const value = () => settings[key()] as unknown;
  const control = props.spec.control;

  return (
    <Switch>
      <Match when={control.type === "boolean"}>
        <button
          role="switch"
          aria-checked={value() === true}
          class="toggle"
          classList={{ on: value() === true }}
          onClick={() => save(key(), !value() as never)}
        >
          <span class="knob" />
        </button>
      </Match>
      <Match when={control.type === "enum" && control}>
        {(c) => (
          <select
            value={String(value())}
            onChange={(e) => {
              const option = c().options.find((o) => String(o.value) === e.currentTarget.value);
              if (option) void save(key(), option.value as never);
            }}
          >
            <For each={c().options}>{(o) => <option value={String(o.value)}>{tr(o.label)}</option>}</For>
          </select>
        )}
      </Match>
      <Match when={control.type === "number" && control}>
        {(c) => (
          <span class="number-input">
            <input
              type="number"
              min={c().min}
              max={c().max}
              step={c().step ?? 1}
              value={Number(value())}
              onChange={(e) => {
                const n = e.currentTarget.valueAsNumber;
                if (!Number.isFinite(n)) return (e.currentTarget.value = String(value()));
                const clamped = Math.min(Math.max(n, c().min), c().max);
                e.currentTarget.value = String(clamped);
                void save(key(), clamped as never);
              }}
            />
            <Show when={c().unit}>
              <span class="unit">{c().unit}</span>
            </Show>
          </span>
        )}
      </Match>
      <Match when={control.type === "string" && control}>
        {(c) => (
          <input
            type="text"
            class="text-input"
            value={String(value())}
            placeholder={c().placeholder}
            spellcheck={false}
            // Enregistré à la validation ou à la sortie du champ, pas à chaque frappe.
            onChange={(e) => void save(key(), e.currentTarget.value.trim() as never)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        )}
      </Match>
      <Match when={control.type === "json"}>
        <button onClick={() => void openSettingsFile()}>{tr("Modifier dans settings.json")}</button>
      </Match>
    </Switch>
  );
}

// ── Galerie de thèmes : survol = aperçu, clic = choix ───────────────────────

function ThemeSwatch(props: { theme: ColorTheme }) {
  const t = props.theme;
  return (
    <div class="swatch" style={{ background: t.ui.bg, color: t.ui.fg, "border-color": t.ui.border }}>
      <div class="swatch-bar" style={{ background: t.ui.bgAlt }}>
        <span style={{ background: t.ui.accent }} />
      </div>
      <pre style={{ "font-family": "var(--font-code)" }}>
        <span style={{ color: t.syntax.keyword }}>const</span> <span style={{ color: t.syntax.variable }}>total</span>{" "}
        <span style={{ color: t.syntax.operator }}>=</span> <span style={{ color: t.syntax.func }}>sum</span>(
        <span style={{ color: t.syntax.number }}>42</span>);{"\n"}
        <span style={{ color: t.syntax.comment, "font-style": "italic" }}>// {t.name}</span>
        {"\n"}
        <span style={{ color: t.syntax.type }}>type</span> <span style={{ color: t.syntax.string }}>"texte"</span>
      </pre>
    </div>
  );
}

function ThemeGallery() {
  const chosen = () => settings["workbench.colorTheme"];
  const choose = (id: string) => {
    setPreviewTheme(null);
    void save("workbench.colorTheme", id);
  };
  return (
    <section class="gallery">
      <h3>{tr("Thème de couleur")}</h3>
      <p class="setting-description">{tr("Survolez un thème pour l'essayer sur toute l'interface, cliquez pour le garder.")}</p>
      <div class="theme-grid" onMouseLeave={() => setPreviewTheme(null)}>
        <button
          class="theme-card"
          classList={{ selected: chosen() === SYSTEM_THEME }}
          onMouseEnter={() => setPreviewTheme(SYSTEM_THEME)}
          onFocus={() => setPreviewTheme(SYSTEM_THEME)}
          onBlur={() => setPreviewTheme(null)}
          onClick={() => choose(SYSTEM_THEME)}
        >
          <div class="swatch-split">
            <ThemeSwatch theme={THEMES.find((t) => t.id === settings["workbench.preferredLightTheme"]) ?? THEMES[1]} />
            <ThemeSwatch theme={THEMES.find((t) => t.id === settings["workbench.preferredDarkTheme"]) ?? THEMES[0]} />
          </div>
          <span class="theme-name">{tr("Système")}</span>
        </button>
        <For each={THEMES}>
          {(theme) => (
            <button
              class="theme-card"
              classList={{ selected: chosen() === theme.id, previewing: previewTheme() === theme.id }}
              onMouseEnter={() => setPreviewTheme(theme.id)}
              onFocus={() => setPreviewTheme(theme.id)}
              onBlur={() => setPreviewTheme(null)}
              onClick={() => choose(theme.id)}
            >
              <ThemeSwatch theme={theme} />
              <span class="theme-name">
                {tr(theme.name)}
                <span class="theme-kind">{tr(theme.dark ? "sombre" : "clair")}</span>
              </span>
            </button>
          )}
        </For>
      </div>
    </section>
  );
}

const SAMPLE_FILES = ["main.ts", "styles.css", "package.json", "README.md", "server.py"];

function IconThemeGallery() {
  return (
    <section class="gallery">
      <h3>{tr("Thème d'icônes")}</h3>
      <div class="icon-theme-grid">
        <For each={ICON_THEMES}>
          {(theme) => (
            <button
              class="icon-theme-card"
              classList={{ selected: settings["workbench.iconTheme"] === theme.id }}
              onClick={() => void save("workbench.iconTheme", theme.id as IconThemeId)}
            >
              <div class="icon-sample">
                <div class="icon-sample-row">
                  <FolderIcon open iconTheme={theme.id} />
                  <span>src</span>
                </div>
                <For each={SAMPLE_FILES}>
                  {(name) => (
                    <div class="icon-sample-row nested">
                      <FileIcon name={name} iconTheme={theme.id} />
                      <span>{name}</span>
                    </div>
                  )}
                </For>
              </div>
              <span class="theme-name">{tr(theme.name)}</span>
              <span class="setting-description">{tr(theme.description)}</span>
            </button>
          )}
        </For>
      </div>
    </section>
  );
}
