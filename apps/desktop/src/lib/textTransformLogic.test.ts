import { describe, expect, it } from "vitest";
import { joinLines, reverseLines, sortLines, sortLinesDesc, titleCase, uniqueLines } from "./textTransformLogic";

describe("transformations de texte", () => {
  it("trie en ordre naturel, sans tenir compte de la casse", () => {
    expect(sortLines(["b10", "B2", "a"])).toEqual(["a", "B2", "b10"]);
    expect(sortLinesDesc(["a", "c", "b"])).toEqual(["c", "b", "a"]);
  });
  it("supprime les doublons et inverse", () => {
    expect(uniqueLines(["a", "b", "a", "c", "b"])).toEqual(["a", "b", "c"]);
    expect(reverseLines(["1", "2", "3"])).toEqual(["3", "2", "1"]);
  });
  it("joint les lignes sans l'indentation", () => {
    expect(joinLines(["  const x = [", "    1,", "    2", "  ];"])).toEqual(["  const x = [ 1, 2 ];"]);
    expect(joinLines(["a", "", "b"])).toEqual(["a b"]);
  });
  it("casse de titre, accents compris", () => {
    expect(titleCase("l'été À PARIS, déjà-vu")).toBe("L'été À Paris, Déjà-Vu");
  });
});
