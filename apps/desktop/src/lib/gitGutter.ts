// Marques de modification dans la gouttière : comparaison du document avec sa version dans HEAD.
import { Chunk } from "@codemirror/merge";
import { RangeSet, RangeSetBuilder, StateEffect, Text } from "@codemirror/state";
import { type EditorView, gutter, GutterMarker, ViewPlugin, type ViewUpdate } from "@codemirror/view";

/** Contenu dans HEAD par chemin normalisé (`null` : fichier absent de HEAD, pas de marques). */
export const baselines = new Map<string, string | null>();

/** Recalcule les marques (version de référence chargée ou changée). */
export const refreshGitGutter = StateEffect.define<null>();

type Kind = "added" | "modified" | "deleted";

class ChangeMarker extends GutterMarker {
  constructor(readonly kind: Kind) {
    super();
  }
  eq(other: ChangeMarker) {
    return other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = `cm-git-${this.kind}`;
    return el;
  }
}

const markers = { added: new ChangeMarker("added"), modified: new ChangeMarker("modified"), deleted: new ChangeMarker("deleted") };

function compute(doc: Text, base: string | null | undefined): RangeSet<GutterMarker> {
  if (base == null) return RangeSet.empty;
  const builder = new RangeSetBuilder<GutterMarker>();
  for (const chunk of Chunk.build(Text.of(base.split("\n")), doc)) {
    if (chunk.fromB === chunk.toB) {
      const line = doc.lineAt(Math.min(chunk.fromB, doc.length));
      builder.add(line.from, line.from, markers.deleted);
      continue;
    }
    const marker = chunk.fromA === chunk.toA ? markers.added : markers.modified;
    const end = Math.min(chunk.endB, doc.length);
    for (let pos = chunk.fromB; pos <= end; ) {
      const line = doc.lineAt(pos);
      builder.add(line.from, line.from, marker);
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

/** `baseline` donne la version de référence du document affiché. */
export function gitGutter(baseline: () => string | null | undefined) {
  const plugin = ViewPlugin.fromClass(
    class {
      markers: RangeSet<GutterMarker>;
      timer: ReturnType<typeof setTimeout> | undefined;
      constructor(readonly view: EditorView) {
        this.markers = compute(view.state.doc, baseline());
      }
      update(update: ViewUpdate) {
        if (update.transactions.some((tr) => tr.effects.some((e) => e.is(refreshGitGutter)))) {
          this.markers = compute(update.state.doc, baseline());
        } else if (update.docChanged) {
          // Décalage immédiat, diff complet après une pause de frappe.
          this.markers = this.markers.map(update.changes);
          clearTimeout(this.timer);
          this.timer = setTimeout(() => this.view.dispatch({ effects: refreshGitGutter.of(null) }), 300);
        }
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [plugin, gutter({ class: "cm-git-gutter", markers: (view) => view.plugin(plugin)?.markers ?? RangeSet.empty })];
}
