import { createEffect, createSignal, For, on, onMount, Show } from "solid-js";
import { compareBase, compareFiles, setCompareBase } from "../lib/compare";
import { ChevronDown, ChevronRight, FileIcon, FolderIcon } from "./Icons";
import {
  commitEdit,
  copyPath,
  editing,
  expandRequest,
  removePath,
  reveal,
  selected,
  setEditing,
  setSelected,
  startCreate,
  startRename,
} from "../lib/explorer";
import { fs, type Entry } from "../lib/ipc";
import { fileStates } from "../lib/git";
import { baseName, norm } from "../lib/paths";
import { affects, fsChange, mergeEntries, notifyChanged } from "../lib/project";
import { activePath, keepTab, openFile, setError, workspace } from "../lib/workspace";
import { openMenu, type MenuItem } from "./ContextMenu";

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
  const dir = entry.isDir ? entry.path : parent;
  return [
    ...(entry.isDir
      ? []
      : [{ label: "Ouvrir", run: () => void openFile(entry.path) }, "separator" as const]),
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

function Node(props: { entry: Entry; depth: number; parent: string }) {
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

  const select = () => setSelected({ path: props.entry.path, isDir: props.entry.isDir, parent: props.parent });

  const onClick = () => {
    select();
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
      if (props.entry.isDir && dir && norm(dir) === norm(props.entry.path)) void expand();
    }),
  );

  const renaming = () => {
    const e = editing();
    return e?.kind === "rename" && norm(e.path) === norm(props.entry.path);
  };
  const creatingHere = () => {
    const e = editing();
    return e && e.kind !== "rename" && open() && norm(e.dir) === norm(props.entry.path) ? e.kind : null;
  };

  // Fichier : son état ; dossier : « M » s'il contient des modifications.
  const gitLetter = () => {
    const key = norm(props.entry.path);
    const own = fileStates().get(key);
    if (own || !props.entry.isDir) return own;
    for (const p of fileStates().keys()) if (p.startsWith(key + "/")) return "M";
    return undefined;
  };

  return (
    <>
      <Show
        when={!renaming()}
        fallback={<NameInput initial={props.entry.name} depth={props.depth} dir={props.entry.isDir} />}
      >
        <div
          class="tree-row"
          classList={{
            active: activePath() === props.entry.path,
            selected: selected()?.path === props.entry.path,
          }}
          data-git={gitLetter()}
          style={{ "padding-left": `${8 + props.depth * 12}px` }}
          onClick={onClick}
          onDblClick={() => !props.entry.isDir && keepTab(props.entry.path)}
          onContextMenu={(e) => {
            select();
            openMenu(e, itemsFor(props.entry, props.parent));
          }}
          title={props.entry.path}
        >
          <span class="tree-icon">
            <Show when={props.entry.isDir}>{open() ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</Show>
          </span>
          {props.entry.isDir ? <FolderIcon open={open()} /> : <FileIcon name={props.entry.name} />}
          <span class="tree-name">{props.entry.name}</span>
        </div>
      </Show>
      <Show when={open()}>
        <Show when={creatingHere()}>
          {(kind) => <NameInput initial="" depth={props.depth + 1} dir={kind() === "dir"} />}
        </Show>
        <For each={children()}>
          {(child) => <Node entry={child} depth={props.depth + 1} parent={props.entry.path} />}
        </For>
      </Show>
    </>
  );
}

export function Explorer(props: { root: Entry[] }) {
  const creatingAtRoot = () => {
    const e = editing();
    const root = workspace();
    return e && e.kind !== "rename" && root && norm(e.dir) === norm(root) ? e.kind : null;
  };

  const rootMenu = (e: MouseEvent) => {
    const root = workspace();
    if (!root) return;
    setSelected(null);
    openMenu(e, [
      { label: "Nouveau fichier…", keys: "Ctrl+N", run: () => startCreate("file", root) },
      { label: "Nouveau dossier…", run: () => startCreate("dir", root) },
      "separator",
      { label: "Actualiser", run: () => notifyChanged([root]) },
      { label: "Afficher dans l'explorateur du système", run: () => reveal(root) },
    ]);
  };

  // F2 / Suppr quand l'arbre a le focus.
  const onKey = (e: KeyboardEvent) => {
    if (editing() || !selected()) return;
    if (e.key === "F2") startRename();
    else if (e.key === "Delete") void removePath();
    else if (e.key === "Enter" && !selected()!.isDir) void openFile(selected()!.path);
    else return;
    e.preventDefault();
  };

  return (
    <div class="tree" tabIndex={0} onKeyDown={onKey} onContextMenu={rootMenu}>
      <Show when={creatingAtRoot()}>
        {(kind) => <NameInput initial="" depth={0} dir={kind() === "dir"} />}
      </Show>
      <For each={props.root}>{(entry) => <Node entry={entry} depth={0} parent={workspace() ?? ""} />}</For>
    </div>
  );
}
