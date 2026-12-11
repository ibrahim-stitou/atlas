import { describe, expect, it } from "vitest";
import { categoryOf, orderCommands, pushRecent } from "./paletteLogic";

describe("palette", () => {
  it("lit la catégorie", () => {
    expect(categoryOf("Fichier : enregistrer")).toBe("Fichier");
    expect(categoryOf("Git: Clone")).toBe("Git");
    expect(categoryOf("Basculer")).toBe("");
  });

  it("garde un historique sans doublon", () => {
    expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(pushRecent(["a", "b"], "c", 2)).toEqual(["c", "a"]);
  });

  it("met les récentes en tête puis trie par catégorie", () => {
    const all = [
      { id: "g", title: "Git : pousser" },
      { id: "z", title: "Basculer" },
      { id: "f2", title: "Fichier : ouvrir" },
      { id: "f1", title: "Fichier : enregistrer" },
    ];
    expect(orderCommands(all, ["g", "zz"]).map((x) => `${x.item.id}${x.recent ? "*" : ""}`)).toEqual(["g*", "f1", "f2", "z"]);
  });
});
