import { describe, expect, it } from "vitest";
import { nextRegion } from "./a11y";

describe("nextRegion", () => {
  it("passe à la zone visible suivante, en boucle", () => {
    expect(nextRegion([true, false, true, true], 0, 1)).toBe(2);
    expect(nextRegion([true, false, true, true], 3, 1)).toBe(0);
    expect(nextRegion([true, false, true, true], -1, 1)).toBe(0);
  });
  it("recule en sautant les zones cachées", () => {
    expect(nextRegion([true, false, true], 2, -1)).toBe(0);
    expect(nextRegion([true, false, true], 0, -1)).toBe(2);
  });
  it("aucune zone visible", () => {
    expect(nextRegion([false, false], 0, 1)).toBe(-1);
  });
});
