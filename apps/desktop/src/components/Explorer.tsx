import { createEffect, createSignal, For, on, Show } from "solid-js";
import { fs, type Entry } from "../lib/ipc";
import { affects, fsChange, mergeEntries } from "../lib/project";
import { activePath, openFile, setError } from "../lib/workspace";

function Node(props: { entry: Entry; depth: number }) {
  const [open, setOpen] = createSignal(false);
  const [children, setChildren] = createSignal<Entry[] | null>(null);

  const load = async () => setChildren(mergeEntries(children(), await fs.listDir(props.entry.path)));

  const toggle = async () => {
    if (!props.entry.isDir) return void openFile(props.entry.path);
    if (!open() && children() === null) {
      try {
        await load();
      } catch (e) {
        setError(String(e));
        return;
      }
    }
    setOpen(!open());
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

  return (
    <>
      <div
        class="tree-row"
        classList={{ active: activePath() === props.entry.path }}
        style={{ "padding-left": `${8 + props.depth * 12}px` }}
        onClick={toggle}
        title={props.entry.path}
      >
        <span class="tree-icon">{props.entry.isDir ? (open() ? "▾" : "▸") : ""}</span>
        {props.entry.name}
      </div>
      <Show when={open()}>
        <For each={children()}>{(child) => <Node entry={child} depth={props.depth + 1} />}</For>
      </Show>
    </>
  );
}

export function Explorer(props: { root: Entry[] }) {
  return (
    <div class="tree">
      <For each={props.root}>{(entry) => <Node entry={entry} depth={0} />}</For>
    </div>
  );
}
