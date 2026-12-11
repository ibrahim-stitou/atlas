import { describe, expect, it } from "vitest";
import { conflicts, effectiveKeys, eventKeys, isAssignable, normalizeKeys } from "./keybindingsLogic";

const ev = (key: string, code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("raccourcis", () => {
  it("lit une combinaison indépendamment de la disposition du clavier", () => {
    expect(eventKeys(ev("q", "KeyA", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+A");
    expect(eventKeys(ev("&", "Digit1", { ctrlKey: true }))).toBe("Ctrl+1");
    expect(eventKeys(ev("F5", "F5"))).toBe("F5");
    expect(eventKeys(ev("ArrowUp", "ArrowUp", { altKey: true }))).toBe("Alt+ArrowUp");
    expect(eventKeys(ev("Control", "ControlLeft", { ctrlKey: true }))).toBeNull();
  });

  it("normalise un raccourci écrit à la main", () => {
    expect(normalizeKeys("maj+ctrl+k")).toBe("Ctrl+Shift+K");
    expect(normalizeKeys("Maj+Alt+F")).toBe("Alt+Shift+F");
    expect(normalizeKeys("Ctrl+,")).toBe("Ctrl+,");
    expect(normalizeKeys("Ctrl+")).toBe("");
  });

  it("refuse une touche seule", () => {
    expect(isAssignable("K")).toBe(false);
    expect(isAssignable("Shift+K")).toBe(false);
    expect(isAssignable("Ctrl+K")).toBe(true);
    expect(isAssignable("F7")).toBe(true);
  });

  it("repère les conflits", () => {
    const bindings = [
      { id: "a", keys: "Ctrl+Shift+K" },
      { id: "b", keys: "Maj+Ctrl+K" },
      { id: "c", keys: "" },
    ];
    expect(conflicts("ctrl+shift+k", "a", bindings)).toEqual(["b"]);
    expect(conflicts("Ctrl+J", "a", bindings)).toEqual([]);
  });

  it("préfère le raccourci de l'utilisateur", () => {
    expect(effectiveKeys("a", "Ctrl+A", {})).toBe("Ctrl+A");
    expect(effectiveKeys("a", "Ctrl+A", { a: "Ctrl+B" })).toBe("Ctrl+B");
    expect(effectiveKeys("a", "Ctrl+A", { a: "" })).toBeUndefined();
    expect(effectiveKeys("b", undefined, { b: "F7" })).toBe("F7");
  });
});
