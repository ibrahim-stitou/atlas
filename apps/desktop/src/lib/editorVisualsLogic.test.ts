import { describe, expect, it } from "vitest";
import { guideLevels, indentColumns, minimapWindow } from "./editorVisualsLogic";

describe("aides visuelles de l'éditeur", () => {
  it("colonnes d'indentation", () => {
    expect(indentColumns("    x", 4)).toBe(4);
    expect(indentColumns("\t  x", 4)).toBe(6);
    expect(indentColumns("  \tx", 4)).toBe(4);
    expect(indentColumns("   ", 4)).toBeNull();
    expect(indentColumns("", 4)).toBeNull();
  });
  it("niveaux de guides, lignes vides comprises", () => {
    // function f() {↵  if (x) {↵    a();↵↵    b();↵  }↵↵}
    expect(guideLevels([0, 2, 4, null, 4, 2, null, 0], 2)).toEqual([0, 1, 2, 2, 2, 1, 1, 0]);
    expect(guideLevels([null, null], 2)).toEqual([0, 0]);
  });
  it("fenêtre de la minimap", () => {
    // Le fichier tient : pas de défilement.
    expect(minimapWindow({ lines: 100, pitch: 2, height: 400, scrollRatio: 0.5, firstVisible: 40, visibleLines: 30 })).toEqual({ first: 0, sliderTop: 80, sliderHeight: 60 });
    // 1 000 lignes, 200 visibles dans la minimap, à mi-course.
    const w = minimapWindow({ lines: 1000, pitch: 2, height: 400, scrollRatio: 0.5, firstVisible: 485, visibleLines: 30 });
    expect(w.first).toBe(400);
    expect(w.sliderTop).toBe(170);
  });
});
