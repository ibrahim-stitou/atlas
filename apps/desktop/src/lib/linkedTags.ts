// Renommage lié des balises HTML : modifier le nom de la balise ouvrante modifie la fermante
// (et inversement), comme dans VS Code.
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorState, type TransactionSpec } from "@codemirror/state";
type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

/** Nom de la balise jumelle de `name` (TagName d'un OpenTag ou d'un CloseTag), s'il y en a une. */
function twinTagName(name: SyntaxNode): SyntaxNode | null {
  const tag = name.parent;
  const element = tag?.parent;
  if (!tag || element?.name !== "Element") return null;
  const other =
    tag.name === "OpenTag" ? element.lastChild : tag.name === "CloseTag" ? element.firstChild : null;
  if (!other || other === tag || !/^(OpenTag|CloseTag)$/.test(other.name)) return null;
  return other.getChild("TagName");
}

export const linkedTagRename = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(tr.isUserEvent("input") || tr.isUserEvent("delete"))) return tr;
  const changes: { fromA: number; toA: number; text: string }[] = [];
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => changes.push({ fromA, toA, text: inserted.toString() }));
  if (changes.length !== 1) return tr;
  const { fromA, toA, text } = changes[0];
  if (!/^[\w:.-]*$/.test(text)) return tr;
  const state = tr.startState;
  // Le curseur peut être juste après le nom (« <ul| ») : on cherche le TagName des deux côtés.
  // Arbre analysé au moins jusqu'à la modification : celui de l'état peut s'arrêter avant.
  const tree = ensureSyntaxTree(state, toA, 50) ?? syntaxTree(state);
  let name: SyntaxNode | null = null;
  for (const side of [-1, 1] as const) {
    const node = tree.resolveInner(fromA, side);
    if (node.name === "TagName" && node.from <= fromA && toA <= node.to) name = node;
  }
  if (!name) return tr;
  const twin = twinTagName(name);
  if (!twin || state.sliceDoc(twin.from, twin.to) !== state.sliceDoc(name.from, name.to)) return tr;
  const offset = fromA - name.from;
  const from = tr.changes.mapPos(twin.from + offset, 1);
  const to = tr.changes.mapPos(twin.from + offset + (toA - fromA), 1);
  const mirror: TransactionSpec = { changes: { from, to, insert: text }, sequential: true };
  return [tr, mirror];
});
