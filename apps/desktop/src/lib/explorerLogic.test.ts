import { describe, expect, it } from "vitest";
import { canDrop, isWithin, matchesFilter, movable, rangeBetween, toggled } from "./explorerLogic";

describe("explorateur", () => {
  it("sélectionne une plage dans l'ordre affiché", () => {
    const order = ["a", "b", "c", "d"];
    expect(rangeBetween(order, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeBetween(order, "d", "b")).toEqual(["b", "c", "d"]);
    expect(rangeBetween(order, "x", "c")).toEqual(["c"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
    expect(toggled(["a"], "c")).toEqual(["a", "c"]);
  });

  it("refuse de déposer un dossier dans lui-même", () => {
    expect(canDrop(["C:/p/src"], "C:/p/src/lib")).toBe(false);
    expect(canDrop(["C:/p/src"], "C:/p/src")).toBe(false);
    expect(canDrop(["C:/p/src/a.ts"], "C:/p/src")).toBe(false);
    expect(canDrop(["C:/p/src/a.ts"], "C:/p/docs")).toBe(true);
    expect(canDrop(["C:\p\src\a.ts"], "c:/p/DOCS")).toBe(true);
  });

  it("ne déplace pas deux fois le contenu d'un dossier déplacé", () => {
    expect(movable(["C:/p/src", "C:/p/src/a.ts", "C:/p/b.ts"], "C:/p/docs")).toEqual(["C:/p/src", "C:/p/b.ts"]);
    expect(movable(["C:/p/docs/x.md", "C:/p/b.ts"], "C:/p/docs")).toEqual(["C:/p/b.ts"]);
  });

  it("filtre par mots", () => {
    expect(matchesFilter("src/lib/workspace.ts", "lib work")).toBe(true);
    expect(matchesFilter("src/lib/workspace.ts", "lib zzz")).toBe(false);
    expect(isWithin("C:/p/src/a.ts", "C:/p/src")).toBe(true);
    expect(isWithin("C:/p/srcx/a.ts", "C:/p/src")).toBe(false);
  });
});
