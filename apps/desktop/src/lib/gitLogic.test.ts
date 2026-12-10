import { describe, expect, it } from "vitest";
import { age, layoutGraph, parseConflicts, parseRefs, resolveAll, resolveConflict, stashLabel } from "./gitLogic";

const TEXT = `début
<<<<<<< HEAD
notre 1
notre 2
=======
leur
>>>>>>> autre
milieu
<<<<<<< HEAD
a
||||||| base
b
=======
c
>>>>>>> autre
fin
`;

describe("conflits", () => {
  it("repère les blocs, avec ou sans ancêtre commun", () => {
    const cs = parseConflicts(TEXT);
    expect(cs).toHaveLength(2);
    expect(TEXT.slice(cs[0].ours.from, cs[0].ours.to)).toBe("notre 1\nnotre 2\n");
    expect(TEXT.slice(cs[0].theirs.from, cs[0].theirs.to)).toBe("leur\n");
    expect(cs[0].base).toBeNull();
    expect(cs[0].oursLabel).toBe("HEAD");
    expect(cs[0].theirsLabel).toBe("autre");
    expect(cs[0].markers).toHaveLength(3);
    expect(TEXT.slice(cs[1].base!.from, cs[1].base!.to)).toBe("b\n");
    expect(cs[1].markers).toHaveLength(4);
    expect(TEXT.slice(cs[0].from, cs[0].to).startsWith("<<<<<<<")).toBe(true);
    expect(TEXT.slice(cs[0].to).startsWith("milieu")).toBe(true);
  });

  it("résout un bloc ou tout le fichier", () => {
    const [c] = parseConflicts(TEXT);
    expect(resolveConflict(TEXT, c, "both").insert).toBe("notre 1\nnotre 2\nleur\n");
    expect(resolveAll(TEXT, "ours")).toBe("début\nnotre 1\nnotre 2\nmilieu\na\nfin\n");
    expect(resolveAll(TEXT, "theirs")).toBe("début\nleur\nmilieu\nc\nfin\n");
  });

  it("ignore un texte sans conflit ou un bloc incomplet", () => {
    expect(parseConflicts("a\n=======\nb\n")).toEqual([]);
    expect(parseConflicts("<<<<<<< x\na\n")).toEqual([]);
  });

  it("accepte les fins de ligne CRLF", () => {
    const crlf = TEXT.replace(/\n/g, "\r\n");
    expect(parseConflicts(crlf)).toHaveLength(2);
  });
});

describe("graphe des commits", () => {
  it("place une branche fusionnée dans une seconde colonne", () => {
    // m fusionne b (branche) dans a ; a et b descendent de r.
    const rows = layoutGraph([
      { hash: "m", parents: ["a", "b"] },
      { hash: "b", parents: ["r"] },
      { hash: "a", parents: ["r"] },
      { hash: "r", parents: [] },
    ]);
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    expect(rows[0].segments).toContainEqual(expect.objectContaining({ x1: 0, x2: 1, y1: 0.5, y2: 1 }));
    // Sous a, la colonne de b rejoint la colonne 0 où r est attendu.
    expect(rows[2].segments).toContainEqual(expect.objectContaining({ x1: 1, y1: 0, x2: 0, y2: 1 }));
    // La colonne 0 passe à côté de b.
    expect(rows[1].segments).toContainEqual(expect.objectContaining({ x1: 0, y1: 0, x2: 0, y2: 1 }));
    expect(rows[3].segments.filter((s) => s.y2 === 1)).toEqual([]);
    expect(rows[0].color).not.toBe(rows[1].color);
  });

  it("garde une seule colonne pour un historique linéaire", () => {
    const rows = layoutGraph([
      { hash: "c", parents: ["b"] },
      { hash: "b", parents: ["a"] },
      { hash: "a", parents: [] },
    ]);
    expect(rows.every((r) => r.lane === 0 && r.width === 1)).toBe(true);
  });
});

describe("références et âges", () => {
  it("classe les références", () => {
    expect(parseRefs(["HEAD -> main", "origin/main", "origin/HEAD", "tag: v1", "fonction"])).toEqual([
      { kind: "head", name: "main" },
      { kind: "remote", name: "origin/main" },
      { kind: "tag", name: "v1" },
      { kind: "branch", name: "fonction" },
    ]);
  });

  it("nettoie le message d'une remise", () => {
    expect(stashLabel("On main: essai")).toBe("essai");
    expect(stashLabel("WIP on feature: 1a2b3c4 Ajout")).toBe("1a2b3c4 Ajout");
    expect(stashLabel("libre")).toBe("libre");
  });

  it("formule l'âge", () => {
    const now = 1_800_000_000;
    expect(age(now - 30, now)).toBe("à l'instant");
    expect(age(now - 120, now)).toBe("il y a 2 minutes");
    expect(age(now - 86_400, now)).toBe("il y a 1 jour");
    expect(age(now - 3 * 31_536_000, now)).toBe("il y a 3 ans");
  });
});
