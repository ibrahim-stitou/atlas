// Conflits de fusion dans l'éditeur : blocs colorés et actions au-dessus de chaque bloc
// (garder le nôtre, le leur, les deux, ou ouvrir la vue à trois panneaux).
import { type EditorState, type Extension, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { createSignal } from "solid-js";
import { type Conflict, parseConflicts, type Resolution, resolveConflict } from "./gitLogic";
import { docPath, editorHooks } from "./workspace";

/** Fichier ouvert dans la vue de fusion à trois panneaux (chemin absolu), ou null. */
export const [mergeTarget, setMergeTarget] = createSignal<string | null>(null);

const ACTIONS: [Resolution, string, string][] = [
  ["ours", "Garder le nôtre", "Garder la version de la branche actuelle"],
  ["theirs", "Garder le leur", "Garder la version entrante"],
  ["both", "Garder les deux", "Le nôtre puis le leur"],
];

/** Résout le conflit qui contient `pos`. */
export function resolveAt(view: EditorView, pos: number, how: Resolution): boolean {
  const text = view.state.doc.toString();
  const c = parseConflicts(text).find((x) => x.from <= pos && pos < x.to);
  if (!c) return false;
  view.dispatch({ changes: resolveConflict(text, c, how), userEvent: "input.resolve" });
  return true;
}

class ConflictActions extends WidgetType {
  constructor(
    readonly ours: string,
    readonly theirs: string,
    readonly compare: boolean,
  ) {
    super();
  }
  eq(other: ConflictActions) {
    return other.ours === this.ours && other.theirs === this.theirs && other.compare === this.compare;
  }
  toDOM(view: EditorView) {
    const bar = document.createElement("div");
    bar.className = "cm-conflict-actions";
    const add = (label: string, title: string, run: () => void) => {
      if (bar.childElementCount) bar.append(Object.assign(document.createElement("span"), { textContent: " · ", className: "sep" }));
      const a = document.createElement("span");
      a.className = "cm-conflict-action";
      a.textContent = label;
      a.title = title;
      a.addEventListener("mousedown", (e) => {
        e.preventDefault();
        run();
      });
      bar.append(a);
    };
    const at = () => view.posAtDOM(bar);
    for (const [how, label, title] of ACTIONS) add(label, title, () => resolveAt(view, at(), how));
    if (this.compare) {
      add("Comparer (3 panneaux)", "Vue de fusion : le nôtre, le résultat et le leur côte à côte", () => {
        const path = view.state.facet(docPath);
        if (path) setMergeTarget(path);
      });
    }
    const info = document.createElement("span");
    info.className = "cm-conflict-labels";
    info.textContent = `${this.ours || "nôtre"} ↔ ${this.theirs || "leur"}`;
    bar.append(info);
    return bar;
  }
  ignoreEvent() {
    return true;
  }
}

const marker = Decoration.line({ class: "cm-conflict-marker" });
const oursLine = Decoration.line({ class: "cm-conflict-ours" });
const baseLine = Decoration.line({ class: "cm-conflict-base" });
const theirsLine = Decoration.line({ class: "cm-conflict-theirs" });

function build(state: EditorState, compare: boolean): { conflicts: Conflict[]; deco: DecorationSet } {
  const text = state.doc.toString();
  if (!text.includes("<<<<<<<")) return { conflicts: [], deco: Decoration.none };
  const conflicts = parseConflicts(text);
  const out: Range<Decoration>[] = [];
  const b = { add: (from: number, _to: number, d: Decoration) => void out.push(d.range(from)) };
  const doc = state.doc;
  const lines = (r: { from: number; to: number } | null, deco: Decoration) => {
    if (!r || r.to <= r.from) return;
    for (let l = doc.lineAt(r.from).number; l <= doc.lineAt(Math.max(r.from, r.to - 1)).number; l++) b.add(doc.line(l).from, doc.line(l).from, deco);
  };
  for (const c of conflicts) {
    b.add(c.from, c.from, Decoration.widget({ widget: new ConflictActions(c.oursLabel, c.theirsLabel, compare), block: true, side: -1 }));
    b.add(c.from, c.from, marker);
    lines(c.ours, oursLine);
    if (c.base) {
      b.add(c.markers[1], c.markers[1], marker);
      lines(c.base, baseLine);
    }
    const sep = c.markers[c.markers.length - 2];
    b.add(sep, sep, marker);
    lines(c.theirs, theirsLine);
    const end = c.markers[c.markers.length - 1];
    b.add(end, end, marker);
  }
  return { conflicts, deco: Decoration.set(out, true) };
}

/** Extension des conflits ; `compare` ajoute l'action d'ouverture de la vue à trois panneaux. */
export function conflictExtension(compare = true): Extension {
  return StateField.define<{ conflicts: Conflict[]; deco: DecorationSet }>({
    create: (state) => build(state, compare),
    update: (value, tr) => (tr.docChanged ? build(tr.state, compare) : value),
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
}

editorHooks.extensions.push(conflictExtension());
