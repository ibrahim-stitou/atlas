import { describe, expect, it } from "vitest";
import { formatPerf, perfMarkdown } from "./perfLogic";

describe("mesures de performance", () => {
  const r = { startupMs: 1834, workspaceMs: 240.4, indexMs: 95, files: 20000, ramMb: 412, processes: 9 };
  it("met en forme le relevé", () => {
    const lines = formatPerf(r);
    expect(lines[0]).toBe("Démarrage (processus → interface) : 1.83 s");
    expect(lines[1]).toBe("Ouverture du dossier : 240 ms");
    expect(lines[2]).toMatch(/^Indexation : 95 ms \(20\s000 fichiers\)$/);
    expect(formatPerf({ ...r, startupMs: null, files: null })[0]).toMatch(/—$/);
  });
  it("tableau Markdown", () => {
    expect(perfMarkdown(r).split("\n")[2]).toBe("| Démarrage (processus → interface) | 1.83 s |");
  });
});
