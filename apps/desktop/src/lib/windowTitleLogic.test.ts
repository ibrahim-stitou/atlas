import { describe, expect, it } from "vitest";
import { windowTitle } from "./windowTitleLogic";

describe("titre de la fenêtre", () => {
  it("fichier, projet, application", () => {
    expect(windowTitle("C:/p/src/main.ts", "C:/p", false)).toBe("main.ts — p — Atlas");
    expect(windowTitle("C:/p/a.py", "C:/p", true)).toBe("● a.py — p — Atlas");
  });
  it("sans fichier ni dossier", () => {
    expect(windowTitle(null, "C:/projets/demo", false)).toBe("demo — Atlas");
    expect(windowTitle(null, null, false)).toBe("Atlas");
  });
});
