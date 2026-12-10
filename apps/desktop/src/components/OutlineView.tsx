// Vue Structure : symboles du fichier actif en arbre, qui suit le curseur.
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { documentSymbols } from "../lib/lsp";
import { baseName } from "../lib/paths";
import { type OutlineNode, outlinePathAt, outlineTree } from "../lib/symbols";
import { sidebarView, sidebarVisible } from "../lib/ui";
import { activePath, cursor, editTick, goToLine, primaryView } from "../lib/workspace";
import { ChevronDown, ChevronRight } from "./Icons";

/** Lettre et couleur par genre de symbole (numéros LSP). */
const KIND_MARKS: Record<number, [string, string]> = {
  2: ["M", "module"], 3: ["N", "module"], 4: ["P", "module"], 5: ["C", "class"], 6: ["m", "method"], 7: ["p", "field"],
  8: ["f", "field"], 9: ["c", "method"], 10: ["E", "class"], 11: ["I", "class"], 12: ["ƒ", "method"], 13: ["v", "var"],
  14: ["k", "var"], 22: ["e", "field"], 23: ["S", "class"], 26: ["T", "class"],
};

type Status = "none" | "loading" | "noServer" | "ready";

export function OutlineView() {
  const [tree, setTree] = createSignal<OutlineNode[]>([]);
  const [status, setStatus] = createSignal<Status>("none");
  const [filter, setFilter] = createSignal("");
  const [collapsed, setCollapsed] = createSignal(new Set<string>());
  const visible = () => sidebarVisible() && sidebarView() === "outline";

  let timer = 0;
  let loaded = "";
  const load = async () => {
    const view = primaryView();
    const path = activePath();
    if (!view || !path) {
      setTree([]);
      return setStatus("none");
    }
    if (loaded !== path) setStatus("loading");
    const items = await documentSymbols(view);
    if (activePath() !== path) return;
    loaded = path;
    if (items === null) {
      setTree([]);
      return setStatus("noServer");
    }
    setTree(outlineTree(items));
    setStatus("ready");
  };
  createEffect(
    on([activePath, editTick, visible] as const, ([path, , shown], prev) => {
      if (!shown) return;
      clearTimeout(timer);
      // Changement de fichier ou vue affichée : vite ; frappe : après une pause.
      timer = window.setTimeout(() => void load(), prev && prev[0] === path && prev[2] ? 700 : 50);
    }),
  );
  onCleanup(() => clearTimeout(timer));

  const keyOf = (n: OutlineNode) => `${n.line}:${n.name}`;
  const current = createMemo(() => {
    const chain = outlinePathAt(tree(), cursor().line);
    return chain[chain.length - 1];
  });
  const matches = createMemo(() => {
    const q = filter().trim().toLowerCase();
    if (!q) return null;
    const out: OutlineNode[] = [];
    const walk = (nodes: OutlineNode[]) => nodes.forEach((n) => (n.name.toLowerCase().includes(q) && out.push(n), walk(n.children)));
    walk(tree());
    return out;
  });

  const toggle = (n: OutlineNode) =>
    setCollapsed((s) => {
      const next = new Set(s);
      const k = keyOf(n);
      if (!next.delete(k)) next.add(k);
      return next;
    });

  const Row = (props: { node: OutlineNode; depth: number; flat?: boolean }) => {
    const mark = () => KIND_MARKS[props.node.kindId] ?? ["•", "var"];
    const hasChildren = () => !props.flat && props.node.children.length > 0;
    const open = () => !collapsed().has(keyOf(props.node));
    return (
      <>
        <div
          class="outline-item"
          classList={{ current: current() === props.node }}
          style={{ "padding-left": `${4 + props.depth * 12}px` }}
          title={`${props.node.kind} · ligne ${props.node.line}`}
          onClick={() => goToLine(props.node.line, props.node.column)}
          ref={(el) => createEffect(() => current() === props.node && visible() && el.scrollIntoView({ block: "nearest" }))}
        >
          <span
            class="outline-twisty"
            onClick={(e) => {
              if (!hasChildren()) return;
              e.stopPropagation();
              toggle(props.node);
            }}
          >
            <Show when={hasChildren()}>{open() ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</Show>
          </span>
          <span class={`outline-kind kind-${mark()[1]}`}>{mark()[0]}</span>
          <span class="outline-name">{props.node.name}</span>
          <Show when={props.node.detail}>
            <span class="outline-detail">{props.node.detail}</span>
          </Show>
        </div>
        <Show when={hasChildren() && open()}>
          <For each={props.node.children}>{(child) => <Row node={child} depth={props.depth + 1} />}</For>
        </Show>
      </>
    );
  };

  return (
    <div class="outline">
      <header class="sidebar-header">
        <span>Structure{activePath() ? ` · ${baseName(activePath()!)}` : ""}</span>
        <div class="sidebar-actions">
          <button class="icon-button" title="Tout replier" onClick={() => setCollapsed(new Set(tree().filter((n) => n.children.length).map(keyOf)))}>
            −
          </button>
          <button class="icon-button" title="Tout déplier" onClick={() => setCollapsed(new Set<string>())}>
            +
          </button>
        </div>
      </header>
      <input class="outline-filter" placeholder="Filtrer les symboles" value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
      <div class="outline-tree">
        <Show when={status() === "ready"} fallback={
          <p class="empty">
            {status() === "none" ? "Aucun fichier ouvert." : status() === "loading" ? "Chargement des symboles…" : "Pas de serveur de langage pour ce fichier."}
          </p>
        }>
          <Show when={tree().length} fallback={<p class="empty">Aucun symbole dans ce fichier.</p>}>
            <Show when={matches()} fallback={<For each={tree()}>{(n) => <Row node={n} depth={0} />}</For>}>
              {(list) => (
                <Show when={list().length} fallback={<p class="empty">Aucun symbole « {filter()} ».</p>}>
                  <For each={list()}>{(n) => <Row node={n} depth={0} flat />}</For>
                </Show>
              )}
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}
