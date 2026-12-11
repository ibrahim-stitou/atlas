import { describe, expect, it } from "vitest";
import { cycle, mruOrder, touch } from "./tabSwitcherLogic";

describe("Ctrl+Tab", () => {
  it("ordre d'utilisation limité aux onglets ouverts, les autres ensuite", () => {
    expect(mruOrder(["c", "x", "a"], ["a", "b", "c"])).toEqual(["c", "a", "b"]);
  });
  it("met le fichier en tête sans doublon", () => {
    expect(touch(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
  });
  it("parcourt la liste en boucle dans les deux sens", () => {
    expect(cycle(2, 1, 3)).toBe(0);
    expect(cycle(0, -1, 3)).toBe(2);
  });
});
