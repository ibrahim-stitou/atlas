// Hiérarchie d'appels ou de types : arbre déplié à la demande.
import { createSignal, For, Show } from "solid-js";
import { childrenOf, type Hierarchy, type HierarchyMode, type HierarchyNode, hierarchy, MODE_LABELS, setHierarchy, switchMode } from "../lib/hierarchy";
import { relativeTo } from "../lib/paths";
import { showSidebar } from "../lib/ui";
import { openFile, workspace } from "../lib/workspace";
import { ChevronDown, ChevronRight } from "./Icons";

const MAX_DEPTH = 12;

function Node(props: { h: Hierarchy; node: HierarchyNode; depth: number; open?: boolean }) {
  const [children, setChildren] = createSignal<HierarchyNode[] | null>(null);
  const [expanded, setExpanded] = createSignal(false);
  const [loading, setLoading] = createSignal(false);

  const toggle = async () => {
    if (expanded()) return setExpanded(false);
    setExpanded(true);
    if (children() === null) {
      setLoading(true);
      setChildren(await childrenOf(props.h, props.node));
      setLoading(false);
    }
  };
  if (props.open) void toggle();

  return (
    <>
      <div
        class="hier-item"
        style={{ "padding-left": `${6 + props.depth * 14}px` }}
        title={`${props.node.path}:${props.node.line}`}
        onClick={() => void openFile(props.node.path, { line: props.node.line, column: props.node.column })}
      >
        <span
          class="hier-twisty"
          onClick={(e) => {
            e.stopPropagation();
            if (props.depth < MAX_DEPTH) void toggle();
          }}
        >
          <Show when={children()?.length !== 0} fallback={<span class="hier-leaf" />}>
            {expanded() ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </Show>
        </span>
        <span class="hier-name">{props.node.name}</span>
        <span class="hier-detail">
          {props.node.detail || props.node.kind} · {relativeTo(workspace(), props.node.path)}:{props.node.line}
        </span>
      </div>
      <Show when={expanded()}>
        <Show when={loading()}>
          <div class="hier-empty" style={{ "padding-left": `${26 + props.depth * 14}px` }}>
            Chargement…
          </div>
        </Show>
        <Show when={!loading() && children()?.length === 0 && props.depth === 0}>
          <div class="hier-empty" style={{ "padding-left": `${26 + props.depth * 14}px` }}>
            Aucun résultat.
          </div>
        </Show>
        <For each={children() ?? []}>{(child) => <Node h={props.h} node={child} depth={props.depth + 1} />}</For>
      </Show>
    </>
  );
}

export function HierarchyView() {
  const modes = (): HierarchyMode[] =>
    hierarchy()?.mode === "incoming" || hierarchy()?.mode === "outgoing" ? ["incoming", "outgoing"] : ["supertypes", "subtypes"];
  return (
    <Show when={hierarchy()}>
      {(h) => (
        <div class="refs hier">
          <header class="refs-header">
            <span>{h().mode === "incoming" || h().mode === "outgoing" ? "Hiérarchie d'appels" : "Hiérarchie de types"}</span>
            <span class="spacer" />
            <button
              title="Fermer"
              onClick={() => {
                setHierarchy(null);
                showSidebar("explorer");
              }}
            >
              ×
            </button>
          </header>
          <div class="hier-modes">
            <For each={modes()}>
              {(m) => (
                <button classList={{ on: h().mode === m }} onClick={() => switchMode(m)}>
                  {MODE_LABELS[m]}
                </button>
              )}
            </For>
          </div>
          {/* Clé sur le sens : l'arbre est reconstruit quand on change de sens. */}
          <For each={[h()]}>{(current) => <Node h={current} node={current.root} depth={0} open />}</For>
        </div>
      )}
    </Show>
  );
}
