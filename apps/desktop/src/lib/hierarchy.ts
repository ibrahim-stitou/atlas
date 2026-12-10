// Hiérarchie d'appels (appelants / appelés) et de types (parents / enfants), dépliée à la demande
// dans la vue « Résultats » de la barre latérale.
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { type Client, readyClient, references, setReferences, toPosition } from "./lsp";
import { notifyInfo, notifyWarning } from "./notify";
import { SYMBOL_KINDS } from "./symbols";
import { showSidebar } from "./ui";
import { fromUri } from "./uri";
import { withView } from "./workspace";

export type HierarchyMode = "incoming" | "outgoing" | "supertypes" | "subtypes";

export interface HierarchyNode {
  name: string;
  kind: string;
  detail: string;
  path: string;
  line: number;
  column: number;
  /** Élément brut du serveur, renvoyé tel quel pour déplier. */
  raw: any;
}

export interface Hierarchy {
  mode: HierarchyMode;
  root: HierarchyNode;
  client: Client;
}

export const MODE_LABELS: Record<HierarchyMode, string> = {
  incoming: "Appelants",
  outgoing: "Appelés",
  supertypes: "Types parents",
  subtypes: "Sous-types",
};

/** Hiérarchie affichée dans la vue Résultats (à la place des références). */
export const [hierarchy, setHierarchy] = createSignal<Hierarchy | null>(null);

createRoot(() => {
  // Une recherche de références remplace la hiérarchie, et inversement.
  createEffect(on(references, (r) => r && setHierarchy(null), { defer: true }));
  createEffect(on(hierarchy, (h) => h && setReferences(null), { defer: true }));
});

function toNode(item: any): HierarchyNode {
  const range = item.selectionRange ?? item.range;
  return {
    name: item.name,
    kind: SYMBOL_KINDS[item.kind] ?? "",
    detail: item.detail ?? "",
    path: fromUri(item.uri),
    line: range.start.line + 1,
    column: range.start.character,
    raw: item,
  };
}

const isCalls = (mode: HierarchyMode) => mode === "incoming" || mode === "outgoing";

/** Enfants d'un nœud dans le sens demandé. */
export async function childrenOf(h: Hierarchy, node: HierarchyNode): Promise<HierarchyNode[]> {
  const method = isCalls(h.mode) ? `callHierarchy/${h.mode}Calls` : `typeHierarchy/${h.mode}`;
  const result: any[] = (await h.client.request(method, { item: node.raw }).catch(() => null)) ?? [];
  if (h.mode === "incoming") return result.map((c) => toNode(c.from));
  if (h.mode === "outgoing") return result.map((c) => toNode(c.to));
  return result.map(toNode);
}

async function show(mode: HierarchyMode) {
  let done = false;
  withView((view) => {
    done = true;
    void (async () => {
      const calls = isCalls(mode);
      const ready = await readyClient(view);
      const capability = calls ? "callHierarchyProvider" : "typeHierarchyProvider";
      if (!ready?.client.capabilities[capability]) {
        return void notifyWarning(
          calls ? "Le serveur de langage ne fournit pas la hiérarchie d'appels." : "Le serveur de langage ne fournit pas la hiérarchie de types.",
        );
      }
      const prepared: any[] | null = await ready.client
        .request(calls ? "textDocument/prepareCallHierarchy" : "textDocument/prepareTypeHierarchy", {
          textDocument: { uri: ready.uri },
          position: toPosition(view.state.doc, view.state.selection.main.head),
        })
        .catch(() => null);
      if (!prepared?.length) return void notifyInfo("Placez le curseur sur une fonction, une méthode ou un type.");
      setHierarchy({ mode, root: toNode(prepared[0]), client: ready.client });
      showSidebar("refs");
    })();
  });
  return done;
}

export const showCallHierarchy = () => void show("incoming");
export const showTypeHierarchy = () => void show("supertypes");

/** Change de sens (appelants ↔ appelés, parents ↔ sous-types) sans refaire la préparation. */
export function switchMode(mode: HierarchyMode) {
  const h = hierarchy();
  if (h && isCalls(mode) === isCalls(h.mode)) setHierarchy({ ...h, mode });
}
