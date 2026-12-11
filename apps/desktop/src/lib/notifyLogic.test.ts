import { describe, expect, it } from "vitest";
import { parseMuted, routeNotice } from "./notifyLogic";

describe("aiguillage des notifications", () => {
  const muted = new Set(["Lumen est à jour."]);
  it("bulle par défaut, historique seul en Ne pas déranger", () => {
    expect(routeNotice("info", "x", muted, false)).toBe("toast");
    expect(routeNotice("warning", "x", muted, true)).toBe("history");
  });
  it("message masqué : ni bulle ni historique", () => {
    expect(routeNotice("info", "Lumen est à jour.", muted, false)).toBe("muted");
  });
  it("les erreurs passent toujours", () => {
    expect(routeNotice("error", "Lumen est à jour.", muted, true)).toBe("toast");
  });
  it("liste enregistrée invalide ignorée", () => {
    expect(parseMuted(null).size).toBe(0);
    expect(parseMuted("{oops").size).toBe(0);
    expect([...parseMuted('["a", 3, "b"]')]).toEqual(["a", "b"]);
  });
});
