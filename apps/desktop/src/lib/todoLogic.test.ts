import { describe, expect, it } from "vitest";
import { groupTodos, parseTodo, TODO_TAGS, type TodoMatch } from "./todoLogic";

const m = (text: string, rel = "src/a.ts", line = 1): TodoMatch => ({ path: `/w/${rel}`, rel, line, column: 0, text });

describe("marqueurs TODO", () => {
  it("lit l'étiquette et la note selon le langage", () => {
    expect(parseTodo(m("  // TODO: gérer le cas vide"))).toMatchObject({ tag: "TODO", note: "gérer le cas vide", column: 5 });
    expect(parseTodo(m("x = 1  # FIXME(ibrahim) arrondi faux"))).toMatchObject({ tag: "FIXME", note: "arrondi faux" });
    expect(parseTodo(m("/* HACK - contournement WebView2 */"))).toMatchObject({ tag: "HACK", note: "contournement WebView2" });
    expect(parseTodo(m("<!-- XXX à revoir -->"))).toMatchObject({ tag: "XXX", note: "à revoir" });
    expect(parseTodo(m(" * TODO"))).toMatchObject({ tag: "TODO", note: "" });
  });

  it("ignore les marqueurs hors commentaire", () => {
    expect(parseTodo(m('const TODO = "liste";'))).toBeNull();
    expect(parseTodo(m("enum Etat { TODO, DONE }"))).toBeNull();
    expect(parseTodo(m("// todo minuscule"))).toBeNull();
  });

  it("groupe par fichier, trie et filtre", () => {
    const all = new Set(TODO_TAGS);
    const matches = [m("// TODO b", "z.ts", 9), m("// FIXME a", "a.ts", 3), m("// TODO c", "z.ts", 2), m("let TODO = 1", "a.ts", 1)];
    const groups = groupTodos(matches, all);
    expect(groups.map((g) => g.rel)).toEqual(["a.ts", "z.ts"]);
    expect(groups[1].items.map((i) => i.line)).toEqual([2, 9]);
    expect(groupTodos(matches, new Set(["FIXME"] as const)).map((g) => g.rel)).toEqual(["a.ts"]);
    expect(groupTodos(matches, all, "C").flatMap((g) => g.items.map((i) => i.note))).toEqual(["c"]);
  });
});
