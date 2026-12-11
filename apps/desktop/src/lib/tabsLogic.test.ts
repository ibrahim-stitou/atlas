import { describe, expect, it } from "vitest";
import { clampMove, dropIndex, moved } from "./tabsLogic";

const list = [{ path: "a", pinned: true }, { path: "b", pinned: true }, { path: "c" }, { path: "d" }];

describe("onglets", () => {
  it("garde les épinglés en tête", () => {
    expect(clampMove(list, 3, 0)).toBe(2);
    expect(clampMove(list, 0, 3)).toBe(1);
    expect(clampMove(list, 2, 3)).toBe(3);
    expect(clampMove(list, 1, 0)).toBe(0);
  });

  it("déplace un élément", () => {
    expect(moved(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moved(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });

  it("calcule la place de dépôt", () => {
    const rects = [0, 100, 200].map((left) => ({ left, width: 100 }));
    expect(dropIndex(10, rects, 2)).toBe(0);
    expect(dropIndex(160, rects, 0)).toBe(1);
    expect(dropIndex(290, rects, 0)).toBe(2);
    expect(dropIndex(140, rects, 1)).toBe(1);
  });
});
