import { describe, expect, it } from "vitest";
import { clampPosition, parsePositions, remember } from "./positionsLogic";

describe("positions par fichier", () => {
  it("garde le plus récent en dernier et oublie les plus anciens", () => {
    let p = remember({}, "a", { anchor: 1, head: 1, top: 0 }, 2);
    p = remember(p, "b", { anchor: 2, head: 2, top: 0 }, 2);
    p = remember(p, "a", { anchor: 3, head: 3, top: 0 }, 2);
    p = remember(p, "c", { anchor: 4, head: 4, top: 0 }, 2);
    expect(Object.keys(p)).toEqual(["a", "c"]);
    expect(p.a.anchor).toBe(3);
  });
  it("ignore les entrées invalides", () => {
    expect(parsePositions('{"a":{"anchor":1,"head":2,"top":0},"b":{"anchor":-1,"head":0,"top":0},"c":3}')).toEqual({ a: { anchor: 1, head: 2, top: 0 } });
    expect(parsePositions("[1]")).toEqual({});
    expect(parsePositions("oups")).toEqual({});
  });
  it("ramène la position dans un fichier raccourci", () => {
    expect(clampPosition({ anchor: 50, head: 80, top: 40 }, 45)).toEqual({ anchor: 45, head: 45, top: 40 });
  });
});
