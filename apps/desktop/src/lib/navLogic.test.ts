import { describe, expect, it } from "vitest";
import { JumpList, nextBookmark, relativeTime, toggled } from "./navLogic";
import { outlinePathAt, outlineTree } from "./symbols";

const at = (path: string, line: number) => ({ path, line, column: 0 });

describe("JumpList", () => {
  it("revient et avance comme un navigateur", () => {
    const j = new JumpList();
    j.record(at("a.ts", 1));
    j.record(at("b.ts", 40));
    expect(j.travel(-1, at("c.ts", 5))).toEqual(at("b.ts", 40));
    expect(j.travel(-1, at("b.ts", 40))).toEqual(at("a.ts", 1));
    expect(j.travel(-1, at("a.ts", 1))).toBeNull();
    expect(j.travel(1, at("a.ts", 1))).toEqual(at("b.ts", 40));
    expect(j.travel(1, at("b.ts", 40))).toEqual(at("c.ts", 5));
    expect(j.travel(1, at("c.ts", 5))).toBeNull();
  });

  it("fusionne les positions proches et efface l'avance après un nouveau saut", () => {
    const j = new JumpList();
    j.record(at("a.ts", 10));
    j.record(at("a.ts", 14)); // à moins de 10 lignes : remplace
    expect(j.back).toEqual([at("a.ts", 14)]);
    j.record(at("a.ts", 80));
    j.travel(-1, at("b.ts", 1));
    expect(j.forward.length).toBe(1);
    j.record(at("c.ts", 3));
    expect(j.forward).toEqual([]);
  });

  it("saute la position actuelle et borne la pile", () => {
    const j = new JumpList(3);
    for (const l of [1, 20, 40, 60]) j.record(at("a.ts", l));
    expect(j.back.map((p) => p.line)).toEqual([20, 40, 60]);
    expect(j.travel(-1, at("a.ts", 60))?.line).toBe(40);
  });
});

describe("signets", () => {
  it("bascule une ligne en gardant l'ordre", () => {
    expect(toggled([3, 9], 5)).toEqual([3, 5, 9]);
    expect(toggled([3, 5, 9], 5)).toEqual([3, 9]);
  });

  it("passe au signet suivant ou précédent, d'un fichier à l'autre, en bouclant", () => {
    const all = { "b.ts": [4], "a.ts": [2, 30] };
    expect(nextBookmark(all, { path: "a.ts", line: 10 }, 1)).toEqual({ path: "a.ts", line: 30 });
    expect(nextBookmark(all, { path: "a.ts", line: 30 }, 1)).toEqual({ path: "b.ts", line: 4 });
    expect(nextBookmark(all, { path: "b.ts", line: 4 }, 1)).toEqual({ path: "a.ts", line: 2 });
    expect(nextBookmark(all, { path: "a.ts", line: 2 }, -1)).toEqual({ path: "b.ts", line: 4 });
    expect(nextBookmark(all, { path: "c.ts", line: 1 }, -1)).toEqual({ path: "b.ts", line: 4 });
    expect(nextBookmark({}, { path: "a.ts", line: 1 }, 1)).toBeNull();
  });
});

describe("relativeTime", () => {
  const now = new Date(2026, 11, 10, 15, 0).getTime();
  it("formule les durées courtes puis les dates", () => {
    expect(relativeTime(now - 20_000, now)).toBe("à l'instant");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("il y a 5 min");
    expect(relativeTime(new Date(2026, 11, 10, 9, 5).getTime(), now)).toBe("aujourd'hui à 09:05");
    expect(relativeTime(new Date(2026, 11, 9, 22, 30).getTime(), now)).toBe("hier à 22:30");
    expect(relativeTime(new Date(2026, 10, 3, 8, 0).getTime(), now)).toMatch(/^3 nov\.? à 08:00$/);
  });
});

describe("structure du fichier", () => {
  const range = (l1: number, l2: number) => ({ start: { line: l1, character: 0 }, end: { line: l2, character: 1 } });

  it("garde l'arbre des DocumentSymbol, trié par ligne", () => {
    const tree = outlineTree([
      { name: "b", kind: 12, range: range(20, 25), selectionRange: range(20, 20) },
      {
        name: "A",
        kind: 5,
        range: range(0, 10),
        selectionRange: range(0, 0),
        children: [
          { name: "m2", kind: 6, range: range(6, 8), selectionRange: range(6, 6) },
          { name: "m1", kind: 6, range: range(2, 4), selectionRange: range(2, 2) },
        ],
      },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["A", "b"]);
    expect(tree[0].children.map((n) => n.name)).toEqual(["m1", "m2"]);
    expect(tree[0]).toMatchObject({ kind: "classe", line: 1, endLine: 11 });
    expect(outlinePathAt(tree, 4).map((n) => n.name)).toEqual(["A", "m1"]);
    expect(outlinePathAt(tree, 15)).toEqual([]);
  });

  it("imbrique une liste à plat (SymbolInformation) par inclusion", () => {
    const loc = (l1: number, l2: number) => ({ uri: "file:///a.ts", range: range(l1, l2) });
    const tree = outlineTree([
      { name: "m", kind: 6, location: loc(2, 4) },
      { name: "A", kind: 5, location: loc(0, 10) },
      { name: "f", kind: 12, location: loc(12, 14) },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["A", "f"]);
    expect(tree[0].children.map((n) => n.name)).toEqual(["m"]);
  });
});
