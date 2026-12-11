import { describe, expect, it } from "vitest";
import { addRecent, parseRecent } from "./recentLogic";

describe("projets récents", () => {
  it("met le dossier en tête sans doublon, casse et séparateurs ignorés", () => {
    expect(addRecent(["C:\\a", "C:\\b"], "c:/B")).toEqual(["c:/B", "C:\\a"]);
    expect(addRecent(["x", "y", "z"], "w", 3)).toEqual(["w", "x", "y"]);
  });
  it("ignore un stockage invalide", () => {
    expect(parseRecent("pas du json")).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('["a", 3, "", "b"]')).toEqual(["a", "b"]);
    expect(parseRecent(null)).toEqual([]);
  });
});
