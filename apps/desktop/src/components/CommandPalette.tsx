import { createEffect, createMemo, createResource, createSignal, For, on, Show, untrack } from "solid-js";
import { docSymbols, openWorkspaceSymbol, workspaceSymbols } from "../lib/lsp";
import { commands as atlasCommands } from "../lib/commands";
import { extensionCommands } from "../lib/extensionHost";
import { rank, type FuzzyMatch } from "../lib/fuzzy";
import type { FileItem } from "../lib/ipc";
import { baseName, norm } from "../lib/paths";
import { files } from "../lib/project";
import { palette, pick, setPalette, setPick } from "../lib/ui";
import { activate, activePath, closeTab, goToLine, openFile, setError, tabs, workspace } from "../lib/workspace";
import { t, tTitle } from "../lib/i18n";
import { categoryOf, orderCommands, pushRecent } from "../lib/paletteLogic";
import { settings } from "../lib/settings";

const RECENT_KEY = "atlas.recentCommands";
function recentCommands(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
const noteCommand = (id: string) => localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(recentCommands(), id)));
import { recentFiles } from "../lib/tabSwitcher";

interface Row {
  /** Identifiant d'un élément de liste de choix. */
  id?: string;
  label: string;
  detail?: string;
  match?: FuzzyMatch;
  /** Décalage de `match.positions` dans `label` (le nom affiché est la fin du chemin). */
  offset?: number;
  /** Intertitre affiché au-dessus de la ligne (début d'un groupe). */
  group?: string;
  /** Fichier de la ligne (Ctrl+P), pour l'aperçu. */
  path?: string;
  run: () => void;
}

function Highlight(props: { text: string; match?: FuzzyMatch; offset?: number }) {
  const parts = createMemo(() => {
    const marked = new Set((props.match?.positions ?? []).map((p) => p - (props.offset ?? 0)));
    const out: { text: string; hit: boolean }[] = [];
    for (let i = 0; i < props.text.length; i++) {
      const hit = marked.has(i);
      const last = out[out.length - 1];
      if (last && last.hit === hit) last.text += props.text[i];
      else out.push({ text: props.text[i], hit });
    }
    return out;
  });
  return <For each={parts()}>{(p) => (p.hit ? <mark>{p.text}</mark> : p.text)}</For>;
}

export function CommandPalette() {
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal(0);
  const [index] = createResource(
    // Nouveau tableau à chaque ouverture : l'index (mis en cache, invalidé par le watcher) est relu.
    () => (palette() !== null && workspace() ? [workspace()] : null),
    () => files().catch((e) => (setError(String(e)), [] as FileItem[])),
  );
  let input!: HTMLInputElement;

  // Symboles du projet (« # ») : demandés aux serveurs après une courte pause de frappe.
  const [symbolQuery, setSymbolQuery] = createSignal<string | null>(null);
  let symbolTimer = 0;
  createEffect(
    on(query, (q) => {
      clearTimeout(symbolTimer);
      if (pick() || !q.startsWith("#")) return setSymbolQuery(null);
      symbolTimer = window.setTimeout(() => setSymbolQuery(q.slice(1).trim()), 150);
    }),
  );
  const [projectSymbols] = createResource(
    () => (symbolQuery() === null ? false : { q: symbolQuery()! }),
    ({ q }) => (q ? workspaceSymbols(q) : Promise.resolve([])),
  );

  createEffect(
    on(palette, (initial) => {
      if (initial === null) return;
      setQuery(initial);
      const request = pick();
      setSelected(request?.current ? Math.max(0, request.items.findIndex((item) => item.id === request.current)) : 0);
      queueMicrotask(() => input?.focus());
    }),
  );

  /** Fermeture sans choix : une liste de choix annule son aperçu. */
  const close = () => {
    undoPreview();
    const request = pick();
    setPick(null);
    setPalette(null);
    request?.onCancel?.();
  };

  const rows = createMemo<Row[]>(() => {
    const q = query();
    const request = pick();
    if (request) {
      return rank(request.items, q, (item) => item.label).map(({ item, match }) => ({
        id: item.id,
        label: item.label,
        detail: item.detail,
        match,
        run: () => request.onAccept(item.id),
      }));
    }
    if (q.startsWith(">")) {
      const commands = [...atlasCommands, ...extensionCommands()];
      const run = (c: (typeof commands)[number]) => () => {
        noteCommand(c.id);
        c.run();
      };
      // Sans requête : les commandes récentes, puis toutes, groupées par catégorie.
      if (!q.slice(1).trim()) {
        let last: string | null = null;
        return orderCommands(commands, recentCommands()).map(({ item, recent }) => {
          const group = recent ? t("Utilisées récemment") : categoryOf(tTitle(item.title)) || t("Autres");
          const row: Row = { label: tTitle(item.title), detail: item.keys, run: run(item), group: group !== last ? group : undefined };
          last = group;
          return row;
        });
      }
      return rank(commands, q.slice(1), (c) => tTitle(c.title)).map(({ item, match }) => ({
        label: tTitle(item.title),
        detail: item.keys,
        match,
        run: run(item),
      }));
    }
    if (q.startsWith("@")) {
      const list = docSymbols();
      if (!list.length) return [{ label: "Aucun symbole (serveur de langage absent ou fichier vide)", run: () => {} }];
      return rank(list, q.slice(1), (s) => s.label, 200).map(({ item, match }) => ({
        label: item.label,
        detail: `${item.detail}  :${item.line}`,
        match,
        run: () => goToLine(item.line, item.column),
      }));
    }
    if (q.startsWith("#")) {
      const name = q.slice(1).trim();
      if (!name) return [{ label: "Tapez le nom d'un symbole du projet (classe, fonction…)", run: () => {} }];
      const list = projectSymbols.latest;
      if (list === null) return [{ label: "Aucun serveur de langage démarré : ouvrez d'abord un fichier du projet", run: () => {} }];
      if (!list || (projectSymbols.loading && !list.length)) return [{ label: "Recherche des symboles…", run: () => {} }];
      if (!list.length) return [{ label: `Aucun symbole « ${name} »`, run: () => {} }];
      return rank(list, name, (s) => s.label, 100).map(({ item, match }) => ({
        label: item.label,
        detail: item.line ? `${item.detail}:${item.line}` : item.detail,
        match,
        run: () => void openWorkspaceSymbol(item),
      }));
    }
    if (q.startsWith(":")) {
      const [line, column] = q.slice(1).split(/[:,]/).map((n) => parseInt(n, 10));
      if (!activePath()) return [{ label: "Aucun fichier ouvert", run: () => {} }];
      if (!Number.isFinite(line)) return [{ label: "Tapez un numéro de ligne, ex. :42 ou :42:5", run: () => {} }];
      return [
        {
          label: `Aller à la ligne ${line}${Number.isFinite(column) ? `, colonne ${column}` : ""}`,
          run: () => goToLine(line, Number.isFinite(column) ? Math.max(0, column - 1) : 0),
        },
      ];
    }
    if (!workspace()) return [{ label: "Ouvrez d'abord un dossier (Ctrl+O)", run: () => {} }];
    const root = workspace()!;
    // Sans requête : les fichiers utilisés récemment (sauf le fichier actif), les onglets, puis le reste.
    const list = index() ?? [];
    // Lus sans suivi : l'aperçu change le fichier actif et les onglets, la liste ne doit pas bouger sous le curseur.
    const { recent, open } = untrack(() => {
      const open = tabs.map((t) => t.path);
      const known = new Set([...list.map((f) => norm(f.path)), ...open.map(norm)]);
      return { open, recent: recentFiles().filter((p) => p !== activePath() && known.has(norm(p))) };
    });
    const items: FileItem[] = q.trim() ? list : [...recent, ...open].map((p) => ({ path: p, rel: relTo(root, p) })).concat(list);
    const seen = new Set<string>();
    const out: Row[] = [];
    for (const { item, match } of rank(items, q, (f) => f.rel, 80)) {
      if (seen.has(item.rel)) continue;
      seen.add(item.rel);
      const name = baseName(item.rel);
      out.push({
        label: name,
        detail: item.rel,
        match,
        offset: item.rel.length - name.length,
        path: item.path,
        run: () => void openFile(item.path),
      });
      if (out.length >= 60) break;
    }
    if (index.loading && out.length === 0) return [{ label: "Indexation des fichiers…", run: () => {} }];
    return out;
  });

  createEffect(on(query, () => setSelected(0), { defer: true }));

  // Aperçu du fichier (Ctrl+P) : parcourir la liste au clavier montre le fichier dans un onglet d'aperçu.
  let before: string | null = null;
  let previewed: string | null = null;
  let navigated = false;
  createEffect(
    on(palette, (p) => {
      if (p === null) return;
      before = activePath();
      previewed = null;
      shown = null;
      navigated = false;
    }),
  );
  // Ne dépend que de la ligne choisie : l'aperçu change le fichier actif, donc la liste.
  let shown: string | null = null;
  createEffect(
    on(selected, (i) => {
      const path = untrack(rows)[i]?.path;
      if (!navigated || !path || path === shown || untrack(pick) || !settings["workbench.editor.previewTabs"]) return;
      shown = path;
      const wasOpen = tabs.some((tab) => tab.path === path);
      void openFile(path, undefined, { preview: true }).then(() => {
        if (!wasOpen) previewed = path;
        input?.focus();
      });
    }),
  );
  /** Annulation : retour à l'onglet d'avant, sans l'aperçu ouvert par la palette. */
  const undoPreview = () => {
    const p = previewed;
    previewed = null;
    if (p && tabs.find((tab) => tab.path === p)?.preview) void closeTab(p);
    if (before && navigated && tabs.some((tab) => tab.path === before)) activate(before);
  };

  // Aperçu de l'élément en surbrillance.
  createEffect(
    on([selected, rows], ([i, list]) => {
      const id = list[i]?.id;
      if (id !== undefined) pick()?.onHighlight?.(id);
    }),
  );

  const accept = (row?: Row) => {
    const r = row ?? rows()[selected()];
    if (!r) return;
    // Un autre choix que le fichier en aperçu : l'aperçu se ferme.
    if (previewed && r.path !== previewed && tabs.find((tab) => tab.path === previewed)?.preview) void closeTab(previewed);
    previewed = null;
    setPick(null);
    setPalette(null);
    r.run();
  };

  const onKey = (e: KeyboardEvent) => {
    const n = rows().length;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") {
      navigated = true;
      setSelected((s) => (s + 1) % Math.max(n, 1));
    } else if (e.key === "ArrowUp") {
      navigated = true;
      setSelected((s) => (s - 1 + n) % Math.max(n, 1));
    }
    else if (e.key === "Enter") accept();
    else return;
    e.preventDefault();
  };

  return (
    <Show when={palette() !== null}>
      <div class="palette-backdrop" onMouseDown={close}>
        <div class="palette" role="dialog" aria-modal="true" aria-label={t("Palette")} onMouseDown={(e) => e.stopPropagation()}>
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-autocomplete="list"
            aria-activedescendant={rows().length ? `palette-option-${selected()}` : undefined}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={onKey}
            placeholder={pick()?.placeholder ?? "Nom de fichier · > commande · @ symbole du fichier · # symbole du projet · : ligne"}
            spellcheck={false}
          />
          <ul class="palette-list" id="palette-list" role="listbox">
            <For each={rows()}>
              {(row, i) => (
                <li
                  id={`palette-option-${i()}`}
                  role="option"
                  aria-selected={i() === selected()}
                  aria-label={[row.group, row.label, row.detail].filter(Boolean).join(", ")}
                  classList={{ selected: i() === selected() }}
                  onMouseMove={() => setSelected(i())}
                  onClick={() => accept(row)}
                  ref={(el) => createEffect(() => i() === selected() && el.scrollIntoView({ block: "nearest" }))}
                >
                  <Show when={row.group}>
                    <div class="palette-group">{row.group}</div>
                  </Show>
                  <span class="palette-label">
                    <Highlight text={row.label} match={row.match} offset={row.offset} />
                  </span>
                  <Show when={row.detail}>
                    <span class="palette-detail">{row.detail}</span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </div>
      </div>
    </Show>
  );
}

function relTo(root: string, path: string) {
  const r = norm(root) + "/";
  const p = norm(path);
  return p.startsWith(r) ? p.slice(r.length) : p;
}
