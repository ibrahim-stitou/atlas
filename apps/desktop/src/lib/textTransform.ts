// Applique les transformations de `textTransformLogic` à l'éditeur, en une seule étape d'annulation.
import { EditorSelection, type ChangeSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { shareMarkdown } from "./shareLogic";
import type { LineTransform } from "./textTransformLogic";

/** Lignes couvertes par chaque sélection (fusionnées) ; tout le fichier si rien n'est sélectionné. */
function lineBlocks(v: EditorView): { from: number; to: number }[] {
  const { state } = v;
  const ranges = state.selection.ranges;
  if (ranges.length === 1 && ranges[0].empty) {
    // Tout le fichier, sans la ligne vide finale (retour à la ligne de fin de fichier).
    const { doc } = state;
    const end = doc.lines > 1 && doc.line(doc.lines).length === 0 ? doc.line(doc.lines - 1).to : doc.length;
    return [{ from: 0, to: end }];
  }
  const blocks: { from: number; to: number }[] = [];
  for (const r of ranges) {
    const first = state.doc.lineAt(r.from);
    // Une sélection qui finit au début d'une ligne n'inclut pas cette ligne.
    const lastPos = r.to > r.from && state.doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to;
    const last = state.doc.lineAt(lastPos);
    const prev = blocks[blocks.length - 1];
    if (prev && first.from <= prev.to + 1) prev.to = Math.max(prev.to, last.to);
    else blocks.push({ from: first.from, to: last.to });
  }
  return blocks;
}

export function transformLines(v: EditorView, fn: LineTransform) {
  const changes: ChangeSpec[] = [];
  for (const b of lineBlocks(v)) {
    const text = v.state.sliceDoc(b.from, b.to);
    const next = fn(text.split("\n")).join("\n");
    if (next !== text) changes.push({ from: b.from, to: b.to, insert: next });
  }
  if (changes.length) v.dispatch({ changes, userEvent: "input.transform", scrollIntoView: true });
  v.focus();
}

/** Sur la sélection, ou sur le mot sous le curseur s'il n'y a pas de sélection. */
export function transformText(v: EditorView, fn: (text: string) => string) {
  const tr = v.state.changeByRange((r) => {
    const range = r.empty ? (v.state.wordAt(r.head) ?? r) : r;
    const text = v.state.sliceDoc(range.from, range.to);
    const insert = fn(text);
    return {
      changes: { from: range.from, to: range.to, insert },
      range: r.empty ? EditorSelection.cursor(r.head) : EditorSelection.range(range.from, range.from + insert.length),
    };
  });
  v.dispatch(v.state.update(tr, { userEvent: "input.transform" }));
  v.focus();
}

/** Lignes sélectionnées (la ligne du curseur sans sélection) en Markdown, copiées dans le presse-papiers. */
export async function copyForSharing(v: EditorView, rel: string): Promise<number> {
  const { state } = v;
  const r = state.selection.main;
  const first = state.doc.lineAt(r.from);
  const last = state.doc.lineAt(r.to > r.from && state.doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to);
  const text = state.sliceDoc(first.from, last.to);
  await navigator.clipboard.writeText(shareMarkdown(rel, first.number, last.number, text));
  return last.number - first.number + 1;
}
