import { createEffect, createMemo, createSignal, For, on, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { compareBase, compareFiles, setCompareBase } from "../lib/compare";
import { ChevronDown, ChevronRight, FileIcon, FolderIcon } from "./Icons";
import {
  commitEdit,
  copyPath,
  editing,
  expandRequest,
  filterOpen,
  movePaths,
  multi,
  removePath,
  reveal,
  revealRequest,
  selected,
  setEditing,
  setExpandRequest,
  setFilterOpen,
  setMulti,
  setSelected,
  startCreate,
  startRename,
  targetsOf,
} from "../lib/explorer";
import { canDrop, isWithin, matchesFilter, rangeBetween, toggled } from "../lib/explorerLogic";
import { fs, type Entry, type FileItem } from "../lib/ipc";
import { fileStates } from "../lib/git";
import { diagnostics } from "../lib/lsp";
import { baseName, norm } from "../lib/paths";
import { affects, fsChange, mergeEntries, notifyChanged } from "../lib/project";
import { settings } from "../lib/settings";
import { activePath, keepTab, openFile, setError, workspace } from "../lib/workspace";
import { t } from "../lib/i18n";
import { openMenu, type MenuItem } from "./ContextMenu";

const same = (a: string, b: string) => norm(a).toLowerCase() === norm(b).toLowerCase();

/** Glisser au-delà de ce seuil (px) déplace les éléments plutôt que de cliquer. */
const DRAG_THRESHOLD = 5;
/** Dossier survolé pendant un glisser-déposer dans l'arbre. */
const [dropTarget, setDropTarget] = createSignal<string | null>(null);
/** Éléments glissés et étiquette qui suit le pointeur. */
const [dragged, setDragged] = createSignal<string[]>([]);
const [ghost, setGhost] = createSignal<{ x: number; y: number; label: string; ok: boolean } | null>(null);
/** Identifiant DOM d'une ligne de l'arbre (pour aria-activedescendant). */
const treeItemId = (path: string) => `tree-${encodeURIComponent(path)}`;
/** Survoler un dossier replié pendant ce délai (ms) le déplie. */
const HOVER_EXPAND_MS = 600;

/** Niveau des problèmes par chemin (1 erreur, 2 avertissement). */
const problemLevels = createMemo(() => {
  const out = new Map<string, number>();
  for (const [path, list] of Object.entries(diagnostics)) {
    let level = 0;
    for (const d of list ?? []) {
      const s = d.severity ?? 1;
      if (s === 1) level = 1;
      else if (s === 2 && level !== 1) level = 2;
    }
    if (level) out.set(norm(path).toLowerCase(), level);
  }
  return out;
});

/** Un dossier prend le pire niveau de son contenu. */
function problemLevel(path: string, isDir: boolean): number {
  const key = norm(path).toLowerCase();
  const levels = problemLevels();
  if (!isDir) return levels.get(key) ?? 0;
  let worst = 0;
  for (const [p, level] of levels) if (p.startsWith(key + "/") && (worst === 0 || level < worst)) worst = level;
  return worst;
}

/** Champ de saisie en ligne (nouveau nom). Entrée ou perte du focus valide, Échap annule. */
function NameInput(props: { initial: string; depth: number; dir: boolean }) {
  let input!: HTMLInputElement;
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    if (commit) void commitEdit(input.value);
    else setEditing(null);
  };
  onMount(() => {
    input.focus();
    // Sélectionne le nom sans l'extension, comme les autres éditeurs.
    const dot = props.initial.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : props.initial.length);
  });
  return (
    <div class="tree-row editing" style={{ "padding-left": `${8 + props.depth * 12}px` }}>
      <span class="tree-icon" />
      {props.dir ? <FolderIcon open={false} /> : <FileIcon name={props.initial} />}
      <input
        ref={input}
        class="tree-input"
        value={props.initial}
        spellcheck={false}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(true);
          else if (e.key === "Escape") finish(false);
        }}
        onBlur={() => finish(true)}
      />
    </div>
  );
}

function compareItems(path: string): MenuItem[] {
  const base = compareBase();
  const active = activePath();
  return [
    { label: "Sélectionner pour comparer", run: () => setCompareBase(path) },
    ...(base && base !== path ? [{ label: `Comparer avec « ${baseName(base)} »`, run: () => compareFiles(base, path) }] : []),
    ...(active && active !== path ? [{ label: "Comparer avec le fichier actif", run: () => compareFiles(path, active) }] : []),
    "separator" as const,
  ];
}

function itemsFor(entry: Entry, parent: string): MenuItem[] {
  const targets = targetsOf(entry.path);
  if (targets.length > 1) {
    return [
      { label: t("Mettre {n} éléments à la corbeille", { n: targets.length }), keys: "Suppr", run: () => void removePath(entry.path) },
      "separator",
      { label: t("Copier les chemins"), run: () => void navigator.clipboard.writeText(targets.join("\n")) },
    ];
  }
  const dir = entry.isDir ? entry.path : parent;
  return [
    ...(entry.isDir ? [] : [{ label: "Ouvrir", run: () => void openFile(entry.path) }, "separator" as const]),
    { label: "Nouveau fichier…", keys: "Ctrl+N", run: () => startCreate("file", dir) },
    { label: "Nouveau dossier…", run: () => startCreate("dir", dir) },
    "separator",
    { label: "Renommer…", keys: "F2", run: () => startRename(entry.path) },
    { label: "Mettre à la corbeille", keys: "Suppr", run: () => void removePath(entry.path) },
    "separator",
    ...(entry.isDir ? [] : compareItems(entry.path)),
    { label: "Copier le chemin", run: () => void copyPath(entry.path) },
    { label: "Copier le chemin relatif", run: () => void copyPath(entry.path, true) },
    { label: "Afficher dans l'explorateur du système", run: () => reveal(entry.path) },
  ];
}

/** Ordre affiché des lignes, pour Maj+clic. */
const visibleOrder = () => [...document.querySelectorAll<HTMLElement>(".tree .tree-row[data-path]")].map((el) => el.dataset.path!);

/** Ctrl+clic ajoute ou retire, Maj+clic étend depuis la sélection ; vrai pour un clic simple. */
function clickSelect(e: MouseEvent, entry: Entry, parent: string): boolean {
  const sel = { path: entry.path, isDir: entry.isDir, parent };
  if (e.ctrlKey || e.metaKey) {
    // La sélection précédente ne compte que si sa ligne est visible (pas fondue dans un dossier compact).
    const prev = selected()?.path;
    const base = multi().length ? multi() : prev && visibleOrder().includes(prev) ? [prev] : [];
    setMulti(toggled(base, entry.path));
    setSelected(sel);
    return false;
  }
  if (e.shiftKey && selected()) {
    setMulti(rangeBetween(visibleOrder(), selected()!.path, entry.path));
    return false;
  }
  setMulti([]);
  setSelected(sel);
  return true;
}

/** Glisser-déposer : les éléments sélectionnés (ou celui-ci) vont dans le dossier survolé. */
function startDrag(e: PointerEvent, entry: Entry) {
  if (e.button !== 0 || e.ctrlKey || e.shiftKey) return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let paths: string[] | null = null;
  let hoverTimer = 0;
  let hovered: string | null = null;
  const targetAt = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    const row = hit?.closest<HTMLElement>(".tree-row[data-path]");
    if (row) return row.dataset.dir === "1" ? row.dataset.path! : row.dataset.parent!;
    return hit?.closest(".tree") ? workspace() : null;
  };
  const onMove = (ev: PointerEvent) => {
    if (!paths && Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_THRESHOLD) return;
    if (!paths) {
      paths = targetsOf(entry.path);
      setDragged(paths);
      document.body.classList.add("tree-dragging");
    }
    const dir = targetAt(ev.clientX, ev.clientY);
    const ok = !!dir && canDrop(paths, dir);
    setDropTarget(ok ? dir : null);
    const what = paths.length > 1 ? t("{n} éléments", { n: paths.length }) : baseName(paths[0]);
    setGhost({ x: ev.clientX, y: ev.clientY, label: ok ? `${what} → ${baseName(dir!)}` : what, ok });
    // Un dossier survolé un instant se déplie.
    if (dir !== hovered) {
      hovered = dir;
      clearTimeout(hoverTimer);
      if (ok && dir) hoverTimer = window.setTimeout(() => setExpandRequest(dir), HOVER_EXPAND_MS);
    }
    // Près des bords, l'arbre défile.
    const tree = document.querySelector<HTMLElement>(".tree");
    if (tree) {
      const box = tree.getBoundingClientRect();
      if (ev.clientY < box.top + 24) tree.scrollTop -= 10;
      else if (ev.clientY > box.bottom - 24) tree.scrollTop += 10;
    }
  };
  const onUp = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    clearTimeout(hoverTimer);
    document.body.classList.remove("tree-dragging");
    const dir = dropTarget();
    setDropTarget(null);
    setDragged([]);
    setGhost(null);
    if (!paths) return;
    // Le clic qui suit le relâchement ne doit pas ouvrir l'élément glissé.
    window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
    if (dir) void movePaths(paths, dir);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

function Node(props: { entry: Entry; depth: number; parent: string; prefix?: string; autoOpen?: boolean }) {
  const [open, setOpen] = createSignal(false);
  const [children, setChildren] = createSignal<Entry[] | null>(null);

  const load = async () => setChildren(mergeEntries(children(), await fs.listDir(props.entry.path)));

  const expand = async () => {
    if (children() === null) {
      try {
        await load();
      } catch (e) {
        setError(String(e));
        return;
      }
    }
    setOpen(true);
  };
  if (props.autoOpen && props.entry.isDir) void expand();

  const onClick = (e: MouseEvent) => {
    if (!clickSelect(e, props.entry, props.parent)) return;
    if (!props.entry.isDir) return void openFile(props.entry.path, undefined, { preview: true });
    if (open()) setOpen(false);
    else void expand();
  };

  // Un dossier déjà chargé se relit quand son contenu change sur le disque ;
  // replié, il sera simplement relu à la prochaine ouverture.
  createEffect(
    on(
      fsChange,
      (change) => {
        if (!props.entry.isDir || children() === null || !affects(change, props.entry.path)) return;
        if (open()) void load().catch(() => setChildren(null));
        else setChildren(null);
      },
      { defer: true },
    ),
  );

  // Création demandée dans ce dossier : on le déplie.
  createEffect(
    on(expandRequest, (dir) => {
      if (props.entry.isDir && dir && same(dir, props.entry.path)) void expand();
    }),
  );

  // Fichier à révéler : ses dossiers parents se déplient, sa ligne défile jusqu'à la vue.
  let row: HTMLDivElement | undefined;
  createEffect(
    on(revealRequest, (req) => {
      if (!req) return;
      if (props.entry.isDir && !same(req.path, props.entry.path) && isWithin(req.path, props.entry.path)) void expand();
      else if (same(req.path, props.entry.path)) {
        setSelected({ path: props.entry.path, isDir: props.entry.isDir, parent: props.parent });
        queueMicrotask(() => row?.scrollIntoView({ block: "nearest" }));
      }
    }),
  );

  const renaming = () => {
    const e = editing();
    return e?.kind === "rename" && same(e.path, props.entry.path);
  };
  const creatingHere = () => {
    const e = editing();
    return e && e.kind !== "rename" && open() && same(e.dir, props.entry.path) ? e.kind : null;
  };
  // Dossiers compacts : un dossier ouvert dont le seul contenu est un dossier se fond avec lui (« src/lib »).
  const compactChild = () => {
    const c = children();
    return settings["explorer.compactFolders"] && open() && !creatingHere() && c?.length === 1 && c[0].isDir ? c[0] : null;
  };

  // Fichier : son état ; dossier : « M » s'il contient des modifications.
  const gitLetter = () => {
    const key = norm(props.entry.path);
    const own = fileStates().get(key);
    if (own || !props.entry.isDir) return own;
    for (const p of fileStates().keys()) if (p.startsWith(key + "/")) return "M";
    return undefined;
  };
  const problem = () => problemLevel(props.entry.path, props.entry.isDir);
  const isSelected = () => (multi().length ? multi().some((p) => same(p, props.entry.path)) : selected()?.path === props.entry.path);

  return (
    <Show
      when={!compactChild()}
      fallback={<Node entry={compactChild()!} depth={props.depth} parent={props.entry.path} prefix={`${props.prefix ?? ""}${props.entry.name}/`} autoOpen />}
    >
      <Show when={!renaming()} fallback={<NameInput initial={props.entry.name} depth={props.depth} dir={props.entry.isDir} />}>
        <div
          ref={row}
          class="tree-row"
          classList={{
            active: activePath() === props.entry.path,
            selected: isSelected(),
            "drop-target": !!dropTarget() && same(dropTarget()!, props.entry.path),
            "drop-inside": !!dropTarget() && !same(dropTarget()!, props.entry.path) && isWithin(props.entry.path, dropTarget()!),
            "drag-source": dragged().some((p) => same(p, props.entry.path)),
            "has-errors": problem() === 1,
            "has-warnings": problem() === 2,
          }}
          id={treeItemId(props.entry.path)}
          role="treeitem"
          aria-level={props.depth + 1}
          aria-expanded={props.entry.isDir ? open() : undefined}
          aria-selected={isSelected()}
          aria-label={`${props.prefix ?? ""}${props.entry.name}`}
          data-path={props.entry.path}
          data-parent={props.parent}
          data-dir={props.entry.isDir ? "1" : "0"}
          data-git={gitLetter()}
          style={{ "padding-left": `${8 + props.depth * 12}px` }}
          onPointerDown={(e) => startDrag(e, props.entry)}
          onClick={onClick}
          onDblClick={() => !props.entry.isDir && keepTab(props.entry.path)}
          onContextMenu={(e) => {
            if (targetsOf(props.entry.path).length <= 1) {
              setMulti([]);
              setSelected({ path: props.entry.path, isDir: props.entry.isDir, parent: props.parent });
            }
            openMenu(e, itemsFor(props.entry, props.parent));
          }}
          title={props.entry.path}
        >
          <span class="tree-icon">
            <Show when={props.entry.isDir}>{open() ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</Show>
          </span>
          {props.entry.isDir ? <FolderIcon open={open()} name={props.entry.name} /> : <FileIcon name={props.entry.name} />}
          <span class="tree-name">
            <Show when={props.prefix}>
              <span class="tree-prefix">{props.prefix}</span>
            </Show>
            {props.entry.name}
          </span>
        </div>
      </Show>
      <Show when={open()}>
        <Show when={creatingHere()}>{(kind) => <NameInput initial="" depth={props.depth + 1} dir={kind() === "dir"} />}</Show>
        <For each={children()}>{(child) => <Node entry={child} depth={props.depth + 1} parent={props.entry.path} />}</For>
      </Show>
    </Show>
  );
}

/** Filtre : liste à plat des fichiers du projet dont le chemin contient les mots saisis. */
function FilterBox() {
  const [query, setQuery] = createSignal("");
  const [files, setFiles] = createSignal<FileItem[]>([]);
  let input!: HTMLInputElement;
  onMount(() => {
    input.focus();
    const root = workspace();
    if (root) void fs.listFiles(root).then(setFiles, (e) => setError(String(e)));
  });
  const MAX = 200;
  const matches = () => (query().trim() ? files().filter((f) => matchesFilter(f.rel, query())) : []);
  const dirOf = (rel: string) => rel.split("/").slice(0, -1).join("/");
  return (
    <div class="tree-filter">
      <input
        ref={input}
        class="tree-filter-input"
        placeholder={t("Filtrer les fichiers (Échap pour fermer)")}
        value={query()}
        spellcheck={false}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") setFilterOpen(false);
          else if (e.key === "Enter" && matches()[0]) void openFile(matches()[0].path);
        }}
      />
      <Show when={query().trim()}>
        <Show when={matches().length} fallback={<div class="tree-filter-empty">{t("Aucun fichier ne correspond.")}</div>}>
          <For each={matches().slice(0, MAX)}>
            {(f) => (
              <div
                class="tree-row"
                classList={{ active: activePath() === f.path }}
                title={f.path}
                onClick={() => void openFile(f.path, undefined, { preview: true })}
                onDblClick={() => keepTab(f.path)}
              >
                <FileIcon name={baseName(f.path)} />
                <span class="tree-name">{baseName(f.path)}</span>
                <span class="tree-filter-dir">{dirOf(f.rel)}</span>
              </div>
            )}
          </For>
          <Show when={matches().length > MAX}>
            <div class="tree-filter-empty">{t("{n} autres fichiers…", { n: matches().length - MAX })}</div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}

export function Explorer(props: { root: Entry[] }) {
  const creatingAtRoot = () => {
    const e = editing();
    const root = workspace();
    return e && e.kind !== "rename" && root && same(e.dir, root) ? e.kind : null;
  };

  const rootMenu = (e: MouseEvent) => {
    const root = workspace();
    if (!root) return;
    setSelected(null);
    setMulti([]);
    openMenu(e, [
      { label: "Nouveau fichier…", keys: "Ctrl+N", run: () => startCreate("file", root) },
      { label: "Nouveau dossier…", run: () => startCreate("dir", root) },
      "separator",
      { label: "Actualiser", run: () => notifyChanged([root]) },
      { label: "Afficher dans l'explorateur du système", run: () => reveal(root) },
    ]);
  };

  // F2 / Suppr / Entrée quand l'arbre a le focus ; Ctrl+F ouvre le filtre, Échap vide la sélection multiple.
  const onKey = (e: KeyboardEvent) => {
    if (editing()) return;
    if (e.ctrlKey && e.key.toLowerCase() === "f") setFilterOpen(true);
    else if (e.key === "Escape" && multi().length) setMulti([]);
    else if (!selected()) return;
    else if (e.key === "F2") startRename();
    else if (e.key === "Delete") void removePath();
    else if (e.key === "Enter" && !selected()!.isDir) void openFile(selected()!.path);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      class="tree"
      classList={{ "drop-root": !!dropTarget() && same(dropTarget()!, workspace() ?? "") }}
      tabIndex={0}
      role="tree"
      aria-label={t("Fichiers")}
      aria-multiselectable="true"
      aria-activedescendant={selected() ? treeItemId(selected()!.path) : undefined}
      onKeyDown={onKey}
      onContextMenu={rootMenu}
    >
      <Show when={filterOpen()}>
        <FilterBox />
      </Show>
      <Show when={ghost()}>
        {(g) => (
          <Portal>
            <div class="tree-ghost" classList={{ invalid: !g().ok }} style={{ left: `${g().x + 14}px`, top: `${g().y + 10}px` }}>
              {g().label}
            </div>
          </Portal>
        )}
      </Show>
      <Show when={!filterOpen()}>
        <Show when={creatingAtRoot()}>{(kind) => <NameInput initial="" depth={0} dir={kind() === "dir"} />}</Show>
        <For each={props.root}>{(entry) => <Node entry={entry} depth={0} parent={workspace() ?? ""} />}</For>
      </Show>
    </div>
  );
}
