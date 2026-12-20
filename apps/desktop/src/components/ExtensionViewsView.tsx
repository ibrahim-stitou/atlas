// Vues en arbre des extensions avec code (`contributes.views`, `view-provider`) : une section par
// vue, éléments demandés à l'extension au dépliage, rafraîchis par `views.refresh`.
import { createResource, createSignal, For, Show } from "solid-js";
import { type ExtensionView, extensionViews, runTreeCommand, type TreeItem, treeChildren, viewVersions } from "../lib/extensionHost";

function Node(props: { view: ExtensionView; item: TreeItem; depth: number }) {
  const [open, setOpen] = createSignal(false);
  const [children] = createResource(
    () => (open() ? { version: viewVersions()[`${props.view.extension}~${props.view.id}`] ?? 0 } : false),
    () => treeChildren(props.view, props.item.id),
  );
  const click = () => {
    if (props.item.expandable) setOpen(!open());
    runTreeCommand(props.view, props.item);
  };
  return (
    <>
      <div
        class="ext-tree-item"
        role="treeitem"
        aria-expanded={props.item.expandable ? open() : undefined}
        style={{ "padding-left": `${8 + props.depth * 12}px` }}
        title={props.item.tooltip ?? props.item.label}
        onClick={click}
      >
        <span class="ext-tree-twisty">{props.item.expandable ? (open() ? "▾" : "▸") : ""}</span>
        <span class="ext-tree-label">{props.item.label}</span>
        <Show when={props.item.description}>
          <span class="ext-tree-description">{props.item.description}</span>
        </Show>
      </div>
      <Show when={open()}>
        <For each={children() ?? []}>{(child) => <Node view={props.view} item={child} depth={props.depth + 1} />}</For>
      </Show>
    </>
  );
}

function Section(props: { view: ExtensionView }) {
  const [open, setOpen] = createSignal(true);
  const [items] = createResource(
    () => (open() ? { version: viewVersions()[`${props.view.extension}~${props.view.id}`] ?? 0 } : false),
    () => treeChildren(props.view, null),
  );
  return (
    <section class="ext-view">
      <header class="ext-view-header" title={props.view.extensionName} onClick={() => setOpen(!open())}>
        <span class="ext-tree-twisty">{open() ? "▾" : "▸"}</span>
        {props.view.name}
      </header>
      <Show when={open()}>
        <div role="tree" aria-label={props.view.name}>
          <Show when={!items.loading && !(items() ?? []).length}>
            <p class="empty">Rien à afficher.</p>
          </Show>
          <For each={items() ?? []}>{(item) => <Node view={props.view} item={item} depth={0} />}</For>
        </div>
      </Show>
    </section>
  );
}

export function ExtensionViewsView() {
  return (
    <div class="ext-views">
      <Show when={extensionViews().length} fallback={<p class="empty">Aucune extension active n'apporte de vue.</p>}>
        <For each={extensionViews()}>{(view) => <Section view={view} />}</For>
      </Show>
    </div>
  );
}
