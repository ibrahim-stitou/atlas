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

/** Symbole qui reçoit les actions Claude (code lens), lignes comptées depuis 0. */
export interface LensTarget {
  name: string;
  kind: string;
  startLine: number;
  endLine: number;
}

/** Fonctions, méthodes, constructeurs et classes ; pas les fonctions locales. */
const LENS_KINDS = new Set([5, 6, 9, 12]);
/** Conteneurs dont on montre les membres (module, espace de noms, classe, interface, structure). */
const LENS_CONTAINERS = new Set([2, 3, 5, 11, 23]);

export function lensTargets(items: any[], max = 300): LensTarget[] {
  const out: LensTarget[] = [];
  const push = (s: any, r: Range) => {
    if (LENS_KINDS.has(s.kind) && out.length < max)
      out.push({ name: s.name, kind: SYMBOL_KINDS[s.kind] ?? "", startLine: r.start.line, endLine: r.end.line });
  };
  if (items.length && items[0].location) {
    // SymbolInformation à plat : les fonctions contenues dans une autre fonction sont écartées.
    const fns = items.filter((s) => s.location?.range && (s.kind === 12 || s.kind === 6));
    const inside = (s: any) =>
      fns.some((f) => f !== s && contains(f.location.range, s.location.range.start) && contains(f.location.range, s.location.range.end));
    for (const s of items) if (s.location?.range && !inside(s)) push(s, s.location.range);
  } else {
    const walk = (level: any[]) => {
      for (const s of level) {
        if (!s.range) continue;
        push(s, s.range);
        if (LENS_CONTAINERS.has(s.kind) && s.children) walk(s.children);
      }
    };
    walk(items);
  }
  // Un seul lens par ligne (surcharges, déclarations sur une même ligne).
  const seen = new Set<number>();
  return out.sort((a, b) => a.startLine - b.startLine).filter((t) => !seen.has(t.startLine) && seen.add(t.startLine));
}

/** Nœud de la vue Structure ; lignes depuis 1. */
export interface OutlineNode {
  name: string;
  kind: string;
  kindId: number;
  detail: string;
  line: number;
  column: number;
  endLine: number;
  children: OutlineNode[];
}

/** Arbre de la vue Structure (DocumentSymbol imbriqués, ou SymbolInformation regroupés par conteneur). */
export function outlineTree(items: any[]): OutlineNode[] {
  if (!items.length) return [];
  const node = (s: any, r: Range, sel: Range): OutlineNode => ({
    name: s.name,
    kind: SYMBOL_KINDS[s.kind] ?? "",
    kindId: s.kind,
    detail: s.detail ?? "",
    line: sel.start.line + 1,
    column: sel.start.character,
    endLine: r.end.line + 1,
    children: [],
  });
  const byLine = (a: OutlineNode, b: OutlineNode) => a.line - b.line || a.column - b.column;
  if (!items[0].location) {
    const walk = (level: any[]): OutlineNode[] =>
      level
        .filter((s) => s.range)
        .map((s) => ({ ...node(s, s.range, s.selectionRange ?? s.range), children: walk(s.children ?? []) }))
        .sort(byLine);
    return walk(items);
  }
  // À plat : un symbole va dans le plus petit symbole qui le contient.
  const flat = items
    .filter((s) => s.location?.range)
    .map((s) => ({ s, n: node(s, s.location.range, s.location.range), r: s.location.range as Range }))
    .sort((a, b) => byLine(a.n, b.n));
  const roots: OutlineNode[] = [];
  const stack: { n: OutlineNode; r: Range }[] = [];
  for (const { n, r } of flat) {
    while (stack.length && !(contains(stack[stack.length - 1].r, r.start) && contains(stack[stack.length - 1].r, r.end))) stack.pop();
    (stack.length ? stack[stack.length - 1].n.children : roots).push(n);
    stack.push({ n, r });
  }
  return roots;
}

/** Chemin (indices) du nœud le plus précis qui contient la ligne `line`. */
export function outlinePathAt(nodes: OutlineNode[], line: number): OutlineNode[] {
  const out: OutlineNode[] = [];
  let level = nodes;
  for (;;) {
    const n = level.find((x) => x.line <= line && line <= x.endLine);
    if (!n) return out;
    out.push(n);
    level = n.children;
  }
}
