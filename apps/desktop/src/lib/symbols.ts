// Symboles de document (LSP) : libellés et chaîne contenant une position. Sans DOM, testé.

interface Range {
  start: Pos;
  end: Pos;
}

export const SYMBOL_KINDS: Record<number, string> = {
  2: "module", 3: "espace de noms", 4: "paquet", 5: "classe", 6: "méthode", 7: "propriété", 8: "champ",
  9: "constructeur", 10: "énumération", 11: "interface", 12: "fonction", 13: "variable", 14: "constante",
  22: "membre d'énumération", 23: "structure", 26: "type",
};

export interface Crumb {
  label: string;
  kind: string;
  line: number;
  column: number;
}

export type Pos = { line: number; character: number };
const before = (a: Pos, b: Pos) => a.line < b.line || (a.line === b.line && a.character <= b.character);
const contains = (r: Range, p: Pos) => before(r.start, p) && before(p, r.end);
const crumbOf = (s: any, r: Range): Crumb => ({
  label: s.name,
  kind: SYMBOL_KINDS[s.kind] ?? "",
  line: r.start.line + 1,
  column: r.start.character,
});

/** Chaîne des symboles contenant `pos` (DocumentSymbol imbriqués ou SymbolInformation à plat). */
export function chainAt(items: any[], pos: Pos): Crumb[] {
  if (!items.length) return [];
  if (!items[0].location) {
    const out: Crumb[] = [];
    let level = items;
    for (;;) {
      const s = level.find((x) => x.range && contains(x.range, pos));
      if (!s) return out;
      out.push(crumbOf(s, s.selectionRange ?? s.range));
      level = s.children ?? [];
    }
  }
  return items
    .filter((s) => s.location?.range && contains(s.location.range, pos))
    .sort((a, b) => (before(a.location.range.start, b.location.range.start) ? -1 : 1))
    .map((s) => crumbOf(s, s.location.range));
}
