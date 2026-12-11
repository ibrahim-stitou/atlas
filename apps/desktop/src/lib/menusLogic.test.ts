import { describe, expect, it } from "vitest";
import { MENUS, menuLabel, neighbourMenu, resolveMenu } from "./menusLogic";

describe("menus", () => {
  it("retire le préfixe de catégorie", () => {
    expect(menuLabel("Fichier : ouvrir un dossier…")).toBe("Ouvrir un dossier…");
    expect(menuLabel("View: zoom in")).toBe("Zoom in");
    expect(menuLabel("Afficher toutes les commandes")).toBe("Afficher toutes les commandes");
  });

  it("ignore les commandes inconnues et les séparateurs en trop", () => {
    const known: Record<string, { title: string; keys?: string }> = { a: { title: "X : un", keys: "Ctrl+U" }, b: { title: "deux" } };
    const items = resolveMenu(["-", "a", "-", "zz", "-", "b", "-", "-"], (id) => known[id]);
    expect(items).toEqual([{ id: "a", label: "Un", keys: "Ctrl+U" }, "-", { id: "b", label: "Deux", keys: undefined }]);
  });

  it("des mnémoniques distinctes", () => {
    expect(new Set(MENUS.map((m) => m.mnemonic)).size).toBe(MENUS.length);
    for (const m of MENUS) expect(m.label.toLowerCase()).toContain(m.mnemonic);
  });

  it("passe d'un menu à l'autre en boucle", () => {
    expect(neighbourMenu(0, -1, 7)).toBe(6);
    expect(neighbourMenu(6, 1, 7)).toBe(0);
  });
});
