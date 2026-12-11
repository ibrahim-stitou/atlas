import { describe, expect, it } from "vitest";
import { groupProblems, type Diag, type ProblemFilter } from "./problemsLogic";

const d = (line: number, severity: number, message: string, source?: string): Diag => ({
  range: { start: { line, character: 0 }, end: { line, character: 1 } },
  severity,
  message,
  source,
});

const all = {
  "C:/p/b.ts": [d(9, 2, "variable inutilisée", "ts"), d(2, 1, "type incompatible", "ts")],
  "C:/p/a.ts": [d(0, 2, "import inutile", "eslint")],
  "C:/p/c.py": [d(4, 3, "suggestion", "pyright")],
};
const rel = (p: string) => p.slice("C:/p/".length);
const every: ProblemFilter = { errors: true, warnings: true, infos: true, text: "", only: null };

describe("groupProblems", () => {
  it("met les fichiers en erreur d'abord, les lignes dans l'ordre", () => {
    const groups = groupProblems(all, every, rel);
    expect(groups.map((g) => rel(g.path))).toEqual(["b.ts", "a.ts", "c.py"]);
    expect(groups[0].items.map((i) => i.range.start.line)).toEqual([2, 9]);
    expect(groups[0]).toMatchObject({ errors: 1, warnings: 1 });
  });

  it("filtre par sévérité, texte et fichier actif", () => {
    expect(groupProblems(all, { ...every, warnings: false, infos: false }, rel).map((g) => rel(g.path))).toEqual(["b.ts"]);
    expect(groupProblems(all, { ...every, text: "ESLINT" }, rel).map((g) => rel(g.path))).toEqual(["a.ts"]);
    expect(groupProblems(all, { ...every, text: "c.py" }, rel)[0].items).toHaveLength(1);
    expect(groupProblems(all, { ...every, only: "C:\\p\\a.ts" }, rel).map((g) => rel(g.path))).toEqual(["a.ts"]);
  });
});
