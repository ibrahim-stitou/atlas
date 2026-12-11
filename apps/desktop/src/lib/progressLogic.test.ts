import { describe, expect, it } from "vitest";
import { applyLspProgress, progressSummary } from "./progressLogic";

describe("progression globale", () => {
  it("suit begin, report et end d'un serveur de langage", () => {
    let job = applyLspProgress(undefined, "a", "Pyright", { kind: "begin", title: "Indexation", percentage: 0 });
    expect(job).toMatchObject({ title: "Indexation", percentage: 0 });
    job = applyLspProgress(job!, "a", "Pyright", { kind: "report", message: "12/40 fichiers", percentage: 30 });
    expect(job).toMatchObject({ title: "Indexation", message: "12/40 fichiers", percentage: 30 });
    expect(applyLspProgress(job!, "a", "Pyright", { kind: "end" })).toBeNull();
    expect(applyLspProgress(undefined, "a", "Pyright", { kind: "report", percentage: 5 })).toBeNull();
  });
  it("résumé court et détail", () => {
    expect(progressSummary([])).toBeNull();
    const s = progressSummary([
      { id: "1", source: "Pyright", title: "Indexation", percentage: 42.4 },
      { id: "2", source: "Git", title: "Publication…" },
    ])!;
    expect(s.label).toBe("Pyright : Indexation 42 % (+1)");
    expect(s.detail).toBe("Pyright : Indexation (42 %)\nGit : Publication…");
  });
});
