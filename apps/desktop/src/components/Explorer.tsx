import { createSignal, For, Show } from "solid-js";
import { fs, type Entry } from "../lib/ipc";
import { activePath, openFile, setError } from "../lib/workspace";

function Node(props: { entry: Entry; depth: number }) {
  const [open, setOpen] = createSignal(false);
  const [children, setChildren] = createSignal<Entry[] | null>(null);

  const toggle = async () => {
    if (!props.entry.isDir) return void openFile(props.entry.path);
    if (!open() && children() === null) {
      try {
        setChildren(await fs.listDir(props.entry.path));
      } catch (e) {
        setError(String(e));
        return;
      }
    }
    setOpen(!open());
  };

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
