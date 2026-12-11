import { describe, expect, it } from "vitest";
import { ISSUES_URL, issueUrl } from "./issueLogic";

describe("signaler un problème", () => {
  it("préremplit le ticket avec la version, encodée dans l'URL", () => {
    const url = new URL(issueUrl("Lumen 0.1.0 · Tauri 2.9 · Mozilla/5.0 (Windows)"));
    expect(`${url.origin}${url.pathname}`).toBe(ISSUES_URL);
    const body = url.searchParams.get("body") ?? "";
    expect(body).toContain("### Environnement\n\nLumen 0.1.0 · Tauri 2.9");
    expect(body).toContain("### Étapes pour reproduire");
  });
});
