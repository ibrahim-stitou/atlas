import { describe, expect, it } from "vitest";
import { categoryOf, groupShortcuts, releaseNotesUrl, startupMessage } from "./helpLogic";

describe("aide intégrée", () => {
  it("regroupe les raccourcis par catégorie, filtre sur le titre et la touche", () => {
    const cmds = [
      { title: "Fichier : enregistrer", keys: "Ctrl+S" },
      { title: "Affichage : mode zen", keys: "Ctrl+Alt+Z" },
      { title: "Fichier : sans raccourci" },
      { title: "Fichier : projets récents", keys: "Ctrl+R" },
    ];
    expect(groupShortcuts(cmds).map(([c, l]) => [c, l.length])).toEqual([["Affichage", 1], ["Fichier", 2]]);
    expect(groupShortcuts(cmds, "ctrl+r")[0][1][0].title).toBe("Fichier : projets récents");
    expect(categoryOf("Sans catégorie")).toBe("Général");
  });
  it("message de démarrage", () => {
    expect(startupMessage(null, "0.1.0")).toBe("welcome");
    expect(startupMessage("0.1.0", "0.2.0")).toBe("updated");
    expect(startupMessage("0.2.0", "0.2.0")).toBeNull();
    expect(releaseNotesUrl("0.2.0")).toMatch(/releases\/tag\/v0\.2\.0$/);
  });
});
