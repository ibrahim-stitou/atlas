// @vitest-environment node
// Thèmes de couleur et d'icônes, schéma de l'écran Paramètres.
import { describe, expect, it } from "vitest";
import { fileBadge } from "./fileIcons";
import { DEFAULTS, sanitize } from "./settings";
import { CATEGORIES, isModified, SCHEMA, searchSettings } from "./settingsSchema";
import { ICON_THEMES, isThemeId, resolveTheme, THEMES, themeById } from "./themes";

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

describe("thèmes de couleur", () => {
  it("ont des identifiants uniques et des couleurs hexadécimales partout", () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    for (const theme of THEMES) {
      for (const group of [theme.ui, theme.editor, theme.syntax]) {
        for (const [name, color] of Object.entries(group)) expect(color, `${theme.id}.${name}`).toMatch(HEX);
      }
    }
  });

  it("proposent des thèmes clairs et sombres", () => {
    expect(THEMES.filter((t) => t.dark).length).toBeGreaterThan(2);
    expect(THEMES.filter((t) => !t.dark).length).toBeGreaterThan(1);
    expect(themeById("dark").dark).toBe(true);
    expect(themeById("light").dark).toBe(false);
  });

  it("résolvent « system » avec le thème préféré du bon mode", () => {
    expect(resolveTheme("system", true, "nord", "github-light").id).toBe("nord");
    expect(resolveTheme("system", false, "nord", "github-light").id).toBe("github-light");
    // Thème préféré du mauvais mode : thème Atlas du mode demandé.
    expect(resolveTheme("system", false, "nord", "dracula").id).toBe("light");
    expect(resolveTheme("dracula", false, "dark", "light").id).toBe("dracula");
    expect(resolveTheme("inconnu", true, "dark", "light").id).toBe("dark");
  });

  it("sont validés à la lecture des paramètres", () => {
    expect(isThemeId("system")).toBe(true);
    expect(isThemeId("monokai")).toBe(true);
    expect(isThemeId("vert-fluo")).toBe(false);
    expect(sanitize({ "workbench.colorTheme": "vert-fluo" })["workbench.colorTheme"]).toBe("dark");
    expect(sanitize({ "workbench.colorTheme": "nord" })["workbench.colorTheme"]).toBe("nord");
    const prefs = sanitize({ "workbench.preferredDarkTheme": "github-light", "workbench.preferredLightTheme": "solarized-light" });
    expect(prefs["workbench.preferredDarkTheme"]).toBe("dark");
    expect(prefs["workbench.preferredLightTheme"]).toBe("solarized-light");
    expect(sanitize({ "workbench.iconTheme": "emoji" })["workbench.iconTheme"]).toBe("colored");
    expect(sanitize({ "workbench.iconTheme": "badges" })["workbench.iconTheme"]).toBe("badges");
  });
});

describe("paramètres de Claude", () => {
  it("n'acceptent qu'un nom de modèle sans espace ni option", () => {
    expect(sanitize({ "claude.model": " opus " })["claude.model"]).toBe("opus");
    expect(sanitize({ "claude.model": "claude-opus-5-5[1m]" })["claude.model"]).toBe("claude-opus-5-5[1m]");
    expect(sanitize({ "claude.model": "opus --verbose" })["claude.model"]).toBe("");
    expect(sanitize({ "claude.permissionMode": "bypassPermissions" })["claude.permissionMode"]).toBe("default");
    expect(sanitize({ "claude.permissionMode": "plan" })["claude.permissionMode"]).toBe("plan");
  });
});

describe("thèmes d'icônes", () => {
  it("abrègent l'extension en pastille", () => {
    expect(fileBadge("main.ts")).toBe("ts");
    expect(fileBadge("data.json")).toBe("{}");
    expect(fileBadge("README.md")).toBe("M↓");
    expect(fileBadge("package.json")).toBe("npm");
    expect(fileBadge("photo.jpeg")).toBe("jpe");
    expect(fileBadge(".env.local")).toBe("env");
    expect(fileBadge("Makefile")).toBe("m");
  });

  it("ont une valeur par défaut connue", () => {
    expect(ICON_THEMES.some((t) => t.id === DEFAULTS["workbench.iconTheme"])).toBe(true);
  });
});

describe("schéma de l'écran Paramètres", () => {
  it("décrit chaque paramètre une fois, dans une catégorie existante", () => {
    const keys = SCHEMA.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(Object.keys(DEFAULTS).sort());
    const categories = new Set<string>(CATEGORIES.map((c) => c.id));
    for (const spec of SCHEMA) expect(categories.has(spec.category), spec.key).toBe(true);
  });

  it("propose la valeur par défaut parmi les choix et dans les bornes", () => {
    for (const spec of SCHEMA) {
      const value = DEFAULTS[spec.key];
      const c = spec.control;
      if (c.type === "enum") expect(c.options.map((o) => o.value), spec.key).toContain(value);
      if (c.type === "number") {
        expect(value as number, spec.key).toBeGreaterThanOrEqual(c.min);
        expect(value as number, spec.key).toBeLessThanOrEqual(c.max);
      }
      if (c.type === "boolean") expect(typeof value, spec.key).toBe("boolean");
    }
  });

  it("cherche sans tenir compte des accents ni de l'ordre des mots", () => {
    const keys = (q: string) => searchSettings(q).map((s) => s.key);
    expect(keys("theme icones")).toContain("workbench.iconTheme");
    expect(keys("police terminal")).toEqual(["terminal.fontSize", "terminal.fontFamily"]);
    expect(keys("thème icônes")).toEqual(keys("theme icones"));
    expect(keys("editor.tabSize")).toEqual(["editor.tabSize"]);
    expect(keys("")).toHaveLength(SCHEMA.length);
    expect(keys("xyzzy")).toEqual([]);
  });

  it("repère les valeurs modifiées, objets compris", () => {
    expect(isModified("editor.fontSize", 13)).toBe(false);
    expect(isModified("editor.fontSize", 14)).toBe(true);
    expect(isModified("lsp.servers", {})).toBe(false);
    expect(isModified("lsp.servers", { Vue: { command: "v", args: [], extensions: ["vue"] } })).toBe(true);
  });
});
