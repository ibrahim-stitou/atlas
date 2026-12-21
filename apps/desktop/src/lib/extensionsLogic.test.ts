import { describe, expect, it } from "vitest";
import { autoUpdatable, indexCategories, manifestCategories, parseOpenVsxDetails, claudeSummary, parseClaudeInventory, openVsxPending, parseIndexDetails, blockReason, parseBlocklist, compareVersions, indexUpdate, latestCompatible, parseExtensionIndex, pluginToolAllowed, applyTextEdits, checksPrompt, claudeActionApplies, fillClaudePrompt, parseClaudeActions, MAX_FINDINGS, parseAgentChecks, parseFindings, MAX_PROVIDED_CHARS, parseContextProviders, providedContext, claudePluginLines, claudePluginRunsPrograms, consentMessage, parseLanguageFeatures, parseViews, providesFeature } from "./extensionsLogic";
import { ACCESS_LOG_SIZE, activation, describeAccess, describeProfile, sortProfiles, diagnosesLanguage, withAccess, projectRelative, atlasTheme, contrastRatio, parseHex, describePermission, languageIdOf, missingPermissions, parseActivationEvents, shouldActivate, checkSettingValue, configurationSection, nestSettings, settingLabel, parseOpenVsxSearch, iconFor, isAtlasTheme, matchesFilter, mergeVsThemes, parseIconTheme, parseManifest, parseRecommendations, resolveRelative, safeRelative, satisfies, includedScopes, languageData, scopeColor, scopeToTag, vsThemeToAtlas, withProjectChoice, projectKey } from "./extensionsLogic";
import { THEMES } from "./themes";

describe("manifestes d'extension", () => {
  it("lit un paquet Atlas", () => {
    const m = parseManifest("acme.night", "atlas", {
      name: "night",
      publisher: "acme",
      displayName: "Nuit",
      version: "1.2.0",
      engines: { atlas: ">=0.5.0" },
      contributes: {
        themes: [{ label: "Nuit bleue", dark: true, path: "themes/nuit.json" }],
        snippets: [{ language: "php", path: "./snippets/php.json" }],
        languages: [{ id: "blade", extensions: [".blade.php", ".blade"], aliases: ["Blade"], grammar: "html" }],
        languageServers: [{ name: "Blade LS", command: "blade-ls", args: ["--stdio"], languages: { ".blade": "blade" } }],
      },
    });
    expect(m.displayName).toBe("Nuit");
    expect(m.engine).toBe(">=0.5.0");
    expect(m.themes).toEqual([{ id: "ext:acme.night/nuit-bleue", label: "Nuit bleue", dark: true, path: "themes/nuit.json" }]);
    expect(m.snippets).toEqual([{ language: "php", path: "snippets/php.json" }]);
    expect(m.languages[0]).toEqual({ id: "blade", extensions: ["blade.php", "blade"], name: "Blade", grammar: "html" });
    expect(m.servers[0]).toMatchObject({ name: "Blade LS", commands: ["blade-ls"], args: ["--stdio"], languages: { blade: "blade" } });
    expect(m.unsupported).toEqual([]);
  });

  it("lit un paquet VS Code et signale ce qu'Atlas ne sait pas encore faire", () => {
    const m = parseManifest("dracula-theme.theme-dracula", "vsix", {
      name: "theme-dracula",
      publisher: "dracula-theme",
      main: "./index.js",
      engines: { vscode: "^1.13.0" },
      contributes: {
        themes: [
          { label: "Dracula", uiTheme: "vs-dark", path: "./theme/dracula.json" },
          { label: "Alucard", uiTheme: "vs", path: "./theme/alucard.json" },
        ],
        grammars: [{ language: "x", path: "./x.tmLanguage.json" }],
        commands: [{ command: "dracula.hello" }],
      },
    });
    expect(m.engine).toBeUndefined();
    expect(m.themes.map((t) => [t.label, t.dark])).toEqual([
      ["Dracula", true],
      ["Alucard", false],
    ]);
    expect(m.unsupported).toEqual(["commandes", "code de l'extension"]);
  });

  it("refuse les chemins qui sortent de l'extension", () => {
    expect(safeRelative("../../etc/passwd")).toBeNull();
    expect(safeRelative("/etc/passwd")).toBeNull();
    expect(safeRelative("C:\\Windows\\x")).toBeNull();
    expect(safeRelative("themes\\a.json")).toBe("themes/a.json");
    const m = parseManifest("a.b", "atlas", { contributes: { themes: [{ label: "X", path: "../x.json" }] } });
    expect(m.themes).toEqual([]);
  });

  it("vérifie la version d'Atlas demandée", () => {
    expect(satisfies("0.4.0", undefined)).toBe(true);
    expect(satisfies("0.4.0", ">=0.5.0")).toBe(false);
    expect(satisfies("0.5.1", ">=0.5.0")).toBe(true);
    expect(satisfies("0.5.3", "^0.5.0")).toBe(true);
    expect(satisfies("0.6.0", "^0.5.0")).toBe(false);
    expect(satisfies("1.9.0", "^1.2.0")).toBe(true);
    expect(satisfies("2.0.0", "^1.2.0")).toBe(false);
  });
});

describe("thèmes VS Code", () => {
  const vs = {
    type: "dark",
    colors: {
      "editor.background": "#282a36",
      "editor.foreground": "#f8f8f2",
      "sideBar.background": "#21222c",
      focusBorder: "#6272a4",
      "editor.selectionBackground": "#44475a",
    },
    tokenColors: [
      { scope: "comment", settings: { foreground: "#6272a4" } },
      { scope: ["keyword", "storage.type"], settings: { foreground: "#ff79c6" } },
      { scope: "string", settings: { foreground: "#f1fa8c" } },
      { scope: "entity.name.function, support.function", settings: { foreground: "#50fa7b" } },
      { scope: "meta.tag string", settings: { foreground: "#000000" } },
      { scope: "keyword.operator", settings: { foreground: "#ff0000" } },
    ],
  };

  it("choisit la règle la plus précise", () => {
    expect(scopeColor(vs, "keyword.control")).toBe("#ff79c6");
    expect(scopeColor(vs, "keyword.operator")).toBe("#ff0000");
    expect(scopeColor(vs, "string.quoted")).toBe("#f1fa8c");
    expect(scopeColor(vs, "support.function")).toBe("#50fa7b");
    expect(scopeColor(vs, "constant.numeric")).toBeUndefined();
  });

  it("convertit les couleurs de l'interface et de la syntaxe", () => {
    const t = vsThemeToAtlas(vs, { id: "ext:d/dracula", label: "Dracula", dark: true }, THEMES[0]);
    expect(t.ui.bg).toBe("#282a36");
    expect(t.ui.bgAlt).toBe("#21222c");
    expect(t.ui.accent).toBe("#6272a4");
    expect(t.editor.selection).toBe("#44475a");
    expect(t.syntax.keyword).toBe("#ff79c6");
    expect(t.syntax.func).toBe("#50fa7b");
    expect(t.syntax.type).toBe("#ff79c6"); // storage.type
    expect(t.syntax.variable).toBe("#f8f8f2"); // pas de règle : couleur du texte
    expect(t.syntax.number).toBe(THEMES[0].syntax.number); // manque : thème de base
  });

  it("écarte un accent transparent ou peu contrasté", () => {
    // Tokyo Night : focusBorder presque transparent.
    const tokyo = { colors: { "editor.background": "#24283b", focusBorder: "#545c7e33", "button.background": "#3d59a1dd", "textLink.foreground": "#7aa2f7", foreground: "#787c99", "editor.foreground": "#a9b1d6" } };
    const t = vsThemeToAtlas(tokyo, { id: "ext:e/tn", label: "Tokyo", dark: true }, THEMES[0]);
    expect(t.ui.accent).toBe("#7aa2f7");
    expect(contrastRatio(t.ui.fg, t.ui.bg)).toBeGreaterThanOrEqual(4.5);
    expect(parseHex("#545c7e33")?.a).toBeCloseTo(0.2, 1);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 0);
  });

  it("applique le thème inclus avant le thème lui-même", () => {
    const merged = mergeVsThemes({ colors: { a: "1", b: "1" }, tokenColors: [{ scope: "x", settings: { foreground: "#111" } }] }, { colors: { b: "2" }, tokenColors: [{ scope: "x", settings: { foreground: "#222" } }] });
    expect(merged.colors).toEqual({ a: "1", b: "2" });
    expect(scopeColor(merged, "x")).toBe("#222");
  });

  it("lit aussi un thème au format Atlas", () => {
    const raw = { ui: { bg: "#000000", nope: "#fff" }, syntax: { keyword: "#ff0000" } };
    expect(isAtlasTheme(raw)).toBe(true);
    expect(isAtlasTheme(vs)).toBe(false);
    const t = atlasTheme(raw, { id: "ext:a/b", label: "B", dark: true }, THEMES[0]);
    expect(t.ui.bg).toBe("#000000");
    expect(t.ui.fg).toBe(THEMES[0].ui.fg);
    expect("nope" in t.ui).toBe(false);
    expect(t.syntax.keyword).toBe("#ff0000");
  });
});

describe("recommandations et filtre", () => {
  it("lit les recommandations d'un projet", () => {
    expect(parseRecommendations({ recommendations: ["Dracula-Theme.theme-dracula", "bad", "../x.y", 3, "a.b", "a.b"] })).toEqual(["dracula-theme.theme-dracula", "a.b"]);
    expect(parseRecommendations(null)).toEqual([]);
  });

  it("filtre sur le nom, l'identifiant, l'éditeur et la description", () => {
    const e = { id: "demo.ocean", displayName: "Océan", description: "Thème bleu", publisher: "demo" };
    expect(matchesFilter(e, "")).toBe(true);
    expect(matchesFilter(e, "BLEU")).toBe(true);
    expect(matchesFilter(e, "ocean")).toBe(true);
    expect(matchesFilter(e, "dracula")).toBe(false);
  });
});

describe("grammaires TextMate", () => {
  it("relie la grammaire JSON à son langage et signale les plist", () => {
    const m = parseManifest("x.gql", "vsix", {
      contributes: {
        languages: [{ id: "graphql", extensions: [".graphql", ".gql"], aliases: ["GraphQL"] }],
        grammars: [
          { language: "graphql", scopeName: "source.graphql", path: "./grammars/graphql.json" },
          { scopeName: "inline.graphql", path: "grammars/inline.json", injectTo: ["source.js", "source.ts"] },
          { language: "old", scopeName: "source.old", path: "old.tmLanguage" },
          { scopeName: "evil", path: "../../evil.json" },
        ],
      },
    });
    expect(m.languages[0].textmate).toBe("source.graphql");
    expect(m.grammars.map((g) => g.scopeName)).toEqual(["source.graphql", "inline.graphql"]);
    expect(m.grammars[1].injectTo).toEqual(["source.js", "source.ts"]);
    expect(m.unsupported).toEqual(["grammaires au format plist"]);
  });

  it("colore d'après la portée la plus précise qui a une correspondance", () => {
    expect(scopeToTag(["source.graphql", "comment.line.graphql"])).toBe("comment");
    expect(scopeToTag(["source.php", "string.quoted.double.php", "constant.character.escape.php"])).toBe("escape");
    expect(scopeToTag(["source.x", "string.quoted.x", "punctuation.definition.string.begin.x"])).toBe("string");
    expect(scopeToTag(["source.x", "meta.function.x", "entity.name.function.x"])).toBe("variableName.function");
    expect(scopeToTag(["source.x", "keyword.control.flow.x"])).toBe("controlKeyword");
    expect(scopeToTag(["source.x", "keywordish"])).toBeNull();
    expect(scopeToTag(["source.x", "meta.block.x"])).toBeNull();
  });
});

describe("langages des extensions", () => {
  it("garde les doubles extensions et la configuration de langage", () => {
    const m = parseManifest("b.blade", "vsix", {
      contributes: { languages: [{ id: "blade", extensions: [".blade.php", ".bad..ext"], aliases: ["Blade"], configuration: "./blade.configuration.json" }] },
    });
    expect(m.languages[0].extensions).toEqual(["blade.php"]);
    expect(m.languages[0].configuration).toBe("blade.configuration.json");
  });

  it("trouve les grammaires incluses, sans les règles locales", () => {
    const g = { patterns: [{ include: "#x" }, { include: "$self" }, { include: "text.html.basic" }], repository: { x: { patterns: [{ include: "source.css#rules" }, { include: "source.css" }] } } };
    expect(includedScopes(g).sort()).toEqual(["source.css", "text.html.basic"]);
  });

  it("lit commentaires et paires de caractères", () => {
    expect(languageData({ comments: { lineComment: "//", blockComment: ["{{--", "--}}"] }, autoClosingPairs: [["{", "}"], { open: "'", close: "'" }, ["{{", "}}"]] })).toEqual({
      commentTokens: { line: "//", block: { open: "{{--", close: "--}}" } },
      closeBrackets: { brackets: ["{", "'"] },
    });
    expect(languageData(null)).toEqual({});
  });
});

describe("thèmes d'icônes", () => {
  const theme = parseIconTheme(
    {
      iconDefinitions: {
        file: { iconPath: "./../icons/file.svg" },
        folder: { iconPath: "../icons/folder.svg" },
        folderOpen: { iconPath: "../icons/folder-open.svg" },
        src: { iconPath: "../icons/folder-src.svg" },
        ts: { iconPath: "../icons/typescript.svg" },
        spec: { iconPath: "../icons/test-ts.svg" },
        docker: { iconPath: "../icons/docker.svg" },
        blade: { iconPath: "../icons/blade.svg" },
        light: { iconPath: "../icons/file-light.svg" },
        font: { fontCharacter: "\\E001" },
        evil: { iconPath: "../../../evil.svg" },
      },
      file: "file",
      folder: "folder",
      folderExpanded: "folderOpen",
      folderNames: { SRC: "src" },
      fileExtensions: { "spec.ts": "spec", md: "font" },
      fileNames: { dockerfile: "docker" },
      languageIds: { typescript: "ts", blade: "blade" },
      light: { file: "light" },
    },
    "dist/material-icons.json",
  );

  it("résout les images SVG dans le paquet seulement", () => {
    expect(theme.icons.file).toBe("icons/file.svg");
    expect(theme.icons.font).toBeUndefined();
    expect(theme.icons.evil).toBeUndefined();
    expect(resolveRelative("a/b.json", "../../x.svg")).toBeNull();
  });

  it("choisit nom exact, extension la plus longue, langage, puis défaut", () => {
    expect(iconFor(theme, "Dockerfile")).toBe("icons/docker.svg");
    expect(iconFor(theme, "app.spec.ts")).toBe("icons/test-ts.svg");
    expect(iconFor(theme, "main.ts")).toBe("icons/typescript.svg");
    expect(iconFor(theme, "welcome.blade.php", { languages: { "blade.php": "blade" } })).toBe("icons/blade.svg");
    expect(iconFor(theme, "README.md")).toBe("icons/file.svg");
    expect(iconFor(theme, "notes.txt", { light: true })).toBe("icons/file-light.svg");
  });

  it("distingue les dossiers ouverts et nommés", () => {
    expect(iconFor(theme, "src", { dir: true })).toBe("icons/folder-src.svg");
    expect(iconFor(theme, "lib", { dir: true })).toBe("icons/folder.svg");
    expect(iconFor(theme, "lib", { dir: true, open: true })).toBe("icons/folder-open.svg");
  });
});

describe("activation par projet", () => {
  it("le choix du projet prime sur le choix global", () => {
    expect(activation("a", [], undefined)).toBe("enabled");
    expect(activation("a", ["a"], undefined)).toBe("disabled");
    expect(activation("a", [], { disabled: ["a"] })).toBe("projectDisabled");
    expect(activation("a", ["a"], { enabled: ["a"] })).toBe("projectEnabled");
  });

  it("identifie un projet par son dossier, sans casse sous Windows", () => {
    expect(projectKey("C:\\Users\\Moi\\Projet\\")).toBe("c:/users/moi/projet");
    expect(projectKey("/home/Moi/Projet/")).toBe("/home/Moi/Projet");
  });

  it("ajoute, déplace et oublie un choix sans laisser d'entrée vide", () => {
    let c = withProjectChoice({}, "p", "a", "disabled");
    expect(c).toEqual({ p: { disabled: ["a"] } });
    c = withProjectChoice(c, "p", "a", "enabled");
    expect(c).toEqual({ p: { enabled: ["a"] } });
    c = withProjectChoice({ ...c, q: { disabled: ["b"] } }, "p", "a", null);
    expect(c).toEqual({ q: { disabled: ["b"] } });
  });
});

describe("recherche Open VSX", () => {
  it("lit les résultats et écarte les dépréciées et les identifiants douteux", () => {
    const r = parseOpenVsxSearch({
      totalSize: 42,
      extensions: [
        { namespace: "dracula-theme", name: "theme-dracula", displayName: "Dracula", version: "2.25.1", downloadCount: 1200, verified: true },
        { namespace: "old", name: "thing", deprecated: true },
        { namespace: "../evil", name: "x" },
        { namespace: "a", name: "b" },
      ],
    });
    expect(r.total).toBe(42);
    expect(r.items.map((i) => i.id)).toEqual(["dracula-theme.theme-dracula", "a.b"]);
    expect(r.items[0]).toMatchObject({ displayName: "Dracula", downloads: 1200, verified: true, publisher: "dracula-theme" });
    expect(r.items[1]).toMatchObject({ displayName: "b", downloads: 0, verified: false });
  });

  it("remonte l'erreur renvoyée par Open VSX", () => {
    expect(() => parseOpenVsxSearch({ error: "Invalid query" })).toThrow("Invalid query");
  });
});

describe("paramètres des extensions", () => {
  const manifest = {
    name: "demo",
    displayName: "Démo",
    contributes: {
      configuration: [
        {
          title: "Démo : serveur",
          properties: {
            "demo.server.trace": { type: "string", enum: ["off", "messages", "verbose"], enumItemLabels: ["Aucune"], default: "off", description: "Journal." },
            "demo.maxProblems": { type: "integer", minimum: 1, maximum: 1000, default: 100, markdownDescription: "Au plus `n` [problèmes](https://x)." },
            "demo.enable": { type: "boolean", default: "oui" },
            "demo.paths": { type: "array", default: ["a"] },
            "demo.old": { type: "boolean", deprecationMessage: "remplacé" },
            "pas une clé": { type: "string" },
            "demo.weird": { type: "function" },
          },
        },
        { properties: { "demo.ratio": { type: ["number", "null"], order: 0 } } },
      ],
    },
  };

  it("lit `contributes.configuration` d'une extension Atlas", () => {
    const m = parseManifest("acme.demo", "atlas", manifest);
    expect(m.settings.map((s) => s.key)).toEqual(["demo.ratio", "demo.server.trace", "demo.maxProblems", "demo.enable", "demo.paths"]);
    const [ratio, trace, max, enable, paths] = m.settings;
    expect(ratio).toMatchObject({ section: "Démo", label: "Ratio", default: 0, control: { type: "number", step: "any" } });
    expect(trace).toMatchObject({ section: "Démo : serveur", label: "Server › Trace", default: "off", description: "Journal." });
    expect(trace.control).toEqual({ type: "enum", options: [{ value: "off", label: "Aucune" }, { value: "messages", label: "messages" }, { value: "verbose", label: "verbose" }] });
    expect(max).toMatchObject({ label: "Max problems", default: 100, description: "Au plus n problèmes.", control: { type: "number", min: 1, max: 1000, step: 1 } });
    expect(enable.default).toBe(false);
    expect(paths).toMatchObject({ control: { type: "json" }, default: ["a"] });
  });

  it("ignore les paramètres d'une extension VS Code, signalés", () => {
    const m = parseManifest("acme.demo", "vsix", manifest);
    expect(m.settings).toEqual([]);
    expect(m.unsupported).toContain("paramètres");
  });

  it("vérifie les valeurs lues dans settings.json", () => {
    const [ratio, trace, max, , paths] = parseManifest("acme.demo", "atlas", manifest).settings;
    expect(checkSettingValue(max, 5000)).toBe(1000);
    expect(checkSettingValue(max, 7.6)).toBe(8);
    expect(checkSettingValue(max, "12")).toBe(100);
    expect(checkSettingValue(ratio, 0.25)).toBe(0.25);
    expect(checkSettingValue(trace, "verbose")).toBe("verbose");
    expect(checkSettingValue(trace, "loud")).toBe("off");
    expect(checkSettingValue(paths, { a: 1 })).toEqual({ a: 1 });
    expect(checkSettingValue(paths, "a")).toEqual(["a"]);
  });

  it("imbrique les réglages et sert les sections demandées", () => {
    const nested = nestSettings({ "demo.server.trace": "off", "demo.maxProblems": 3, "demo.server": "conflit" });
    expect(nested).toEqual({ demo: { server: { trace: "off" }, maxProblems: 3 } });
    expect(configurationSection(nested, "demo.server")).toEqual({ trace: "off" });
    expect(configurationSection(nested, "demo.server.trace")).toBe("off");
    expect(configurationSection(nested, "autre")).toBeNull();
    expect(configurationSection(nested, undefined)).toBe(nested);
  });

  it("libellé tiré de la clé", () => {
    expect(settingLabel("demo.server.maxNumberOfProblems")).toBe("Server › Max number of problems");
    expect(settingLabel("solo")).toBe("Solo");
    expect(settingLabel("demo.format_on-save")).toBe("Format on save");
  });
});

describe("extensions avec code", () => {
  it("lit le composant et les commandes d'un paquet Atlas", () => {
    const m = parseManifest("acme.hello", "atlas", {
      main: "./bin/hello.wasm",
      contributes: {
        commands: [
          { command: "hello.greet", title: "saluer", category: "Bonjour" },
          { command: "hello.greet", title: "doublon" },
          { command: "sans-point", title: "invalide" },
          { command: "hello.untitled" },
          { command: "hello.loop", title: "Bonjour : boucle" },
        ],
      },
    });
    expect(m.main).toBe("bin/hello.wasm");
    expect(m.commands).toEqual([
      { command: "hello.greet", title: "Bonjour : saluer" },
      { command: "hello.loop", title: "Bonjour : boucle" },
    ]);
    expect(m.unsupported).toEqual([]);
  });

  it("refuse un composant hors du paquet ou qui n'est pas du WebAssembly", () => {
    for (const main of ["../x.wasm", "C:/x.wasm", "extension.js"]) {
      const m = parseManifest("a.b", "atlas", { main, contributes: { commands: [{ command: "a.run", title: "Lancer" }] } });
      expect(m.main).toBeUndefined();
      expect(m.commands).toEqual([]);
      expect(m.unsupported).toEqual(["code de l'extension (composant .wasm attendu)"]);
    }
  });

  it("ignore les commandes sans composant, et le code des paquets VS Code", () => {
    expect(parseManifest("a.b", "atlas", { contributes: { commands: [{ command: "a.run", title: "Lancer" }] } }).commands).toEqual([]);
    const v = parseManifest("a.b", "vsix", { main: "./out/extension.wasm", contributes: { commands: [{ command: "a.run", title: "Lancer" }] } });
    expect(v.main).toBeUndefined();
    expect(v.commands).toEqual([]);
    expect(v.unsupported).toEqual(["commandes", "code de l'extension"]);
  });
});

describe("API 0.1.1 des extensions avec code", () => {
  it("lit les fonctions de langage et les vues", () => {
    const m = parseManifest("acme.hello", "atlas", {
      main: "hello.wasm",
      permissions: ["terminal", "workspace:read"],
      contributes: {
        languageFeatures: { completion: ["markdown", "markdown", "bad lang"], hover: ["*"], codeActions: "markdown", formatting: ["plaintext"] },
        views: { explorer: [{ id: "hello.markers", name: "Marqueurs" }, { id: "hello.markers", name: "Doublon" }, { id: "sanspoint", name: "X" }], other: [{ id: "hello.b", name: "B" }] },
      },
    });
    expect(m.languageFeatures).toEqual({ completion: ["markdown"], hover: ["*"], codeActions: [], formatting: ["plaintext"] });
    expect(m.views).toEqual([
      { id: "hello.markers", name: "Marqueurs", container: "explorer" },
      { id: "hello.b", name: "B", container: "other" },
    ]);
    expect(m.permissions).toEqual(["terminal", "workspace:read"]);
    expect(m.unsupported).toEqual([]);
    expect(providesFeature(m, "completion", "markdown")).toBe(true);
    expect(providesFeature(m, "completion", "plaintext")).toBe(false);
    expect(providesFeature(m, "hover", "rust")).toBe(true);
    expect(describePermission("terminal")).toBe("lancer des commandes dans un terminal");
    expect(describeAccess({ time: 0, extension: "a.b", kind: "terminal", target: "git status", allowed: true })).toBe("terminal · git status");
  });

  it("sans composant, ni fonctions de langage ni vues", () => {
    const m = parseManifest("a.b", "atlas", { contributes: { languageFeatures: { hover: ["*"] }, views: { explorer: [{ id: "a.v", name: "V" }] } } });
    expect(m.languageFeatures.hover).toEqual([]);
    expect(m.views).toEqual([]);
    expect(parseLanguageFeatures(null).completion).toEqual([]);
    expect(parseViews(["a"])).toEqual([]);
  });

  it("applique des modifications au texte", () => {
    const r = (l1: number, c1: number, l2: number, c2: number) => ({ start: { line: l1, character: c1 }, end: { line: l2, character: c2 } });
    expect(applyTextEdits("x FIXME y  \nok\n", [{ range: r(0, 9, 0, 11), newText: "" }, { range: r(0, 2, 0, 7), newText: "TODO" }])).toBe("x TODO y\nok\n");
    expect(applyTextEdits("é a", [{ range: r(0, 2, 0, 3), newText: "b" }])).toBe("é b");
    expect(applyTextEdits("a", [{ range: r(5, 0, 5, 0), newText: "!" }])).toBe("a!");
  });
});

describe("activation et droits des extensions avec code", () => {
  it("lit les événements d'activation et ignore les autres", () => {
    expect(parseActivationEvents(["onStartupFinished", "*", "onLanguage:php", "workspaceContains:**/pom.xml", "workspaceContains:src/*.ts", "onCommand:x.y", "onDebug", 3])).toEqual([
      { kind: "startup" },
      { kind: "startup" },
      { kind: "language", id: "php" },
      { kind: "workspaceContains", name: "pom.xml" },
    ]);
  });

  it("décide quand activer", () => {
    const events = parseActivationEvents(["onLanguage:java", "workspaceContains:pom.xml"]);
    expect(shouldActivate(events, {})).toBe(false);
    expect(shouldActivate(events, { language: "Java" })).toBe(true);
    expect(shouldActivate(events, { rootNames: ["src", "POM.xml"] })).toBe(true);
    expect(shouldActivate(parseActivationEvents(["onStartupFinished"]), {})).toBe(true);
    expect(languageIdOf("C:\\p\\App.java")).toBe("java");
    expect(languageIdOf("/p/x.blade", { blade: "blade" })).toBe("blade");
    expect(languageIdOf("/p/x.inconnu")).toBeUndefined();
  });

  it("lit les droits demandés, et ceux qui restent à accorder", () => {
    const m = parseManifest("a.b", "atlas", { main: "a.wasm", permissions: ["workspace:read", "net:api.github.com", "NET:api.github.com", "net:localhost", "process:git", "root", "secrets"] });
    expect(m.permissions).toEqual(["workspace:read", "net:api.github.com", "process:git", "secrets"]);
    expect(m.unsupported).toEqual(["droits inconnus"]);
    expect(parseManifest("a.b", "atlas", { permissions: ["secrets"] }).permissions).toEqual([]);
    expect(missingPermissions(m.permissions, undefined)).toEqual(m.permissions);
    expect(missingPermissions(m.permissions, ["workspace:read", "secrets"])).toEqual(["net:api.github.com", "process:git"]);
    expect(missingPermissions([], [])).toEqual([]);
    expect(m.permissions.map(describePermission)).toEqual(["lire les fichiers du projet", "joindre api.github.com", "lancer le programme git", "conserver des secrets (jetons)"]);
  });
});

describe("API des extensions avec code", () => {
  it("profil : mémoire, temps, appel le plus lent, extensions coûteuses en tête", () => {
    const base = { extension: "acme.a", loaded: true, loads: 1, compileMs: 40, activateMs: 3, memory: 1.5 * (1 << 20), peakMemory: 64 << 20, calls: 1, codeMs: 12, apiMs: 0, stops: 0, slow: 0, slowest: [] };
    expect(describeProfile(base, "A")).toEqual({ label: "A · 1,5 Mo (max 64,0 Mo) · 1 appel", detail: "démarrage 3 ms (+ composant 40 ms) · code 12 ms · API 0 ms" });
    const slow = { ...base, extension: "acme.b", loaded: false, calls: 4, codeMs: 5300, apiMs: 380, stops: 1, slow: 2, slowest: [{ label: "hello.loop", codeMs: 5003, apiMs: 0 }] };
    expect(describeProfile(slow, "B")).toEqual({
      label: "B · déchargée (max 64,0 Mo) · 4 appels",
      detail: "démarrage 3 ms (+ composant 40 ms) · code 5,3 s · API 380 ms · le plus lent : hello.loop 5,0 s · 2 appels lents · 1 arrêt",
    });
    const busy = { ...base, extension: "acme.c", codeMs: 900 };
    expect(sortProfiles([base, busy, slow]).map((p) => p.extension)).toEqual(["acme.b", "acme.c", "acme.a"]);
  });

  it("journal des accès : récent en tête, borné, refus signalés", () => {
    const entry = (i: number, allowed = true) => ({ time: i, extension: "acme.x", kind: "net" as const, target: `https://a.b/${i}`, allowed });
    let log = withAccess([], entry(1));
    log = withAccess(log, entry(2, false));
    expect(log.map((e) => e.time)).toEqual([2, 1]);
    expect(describeAccess(log[0])).toBe("refusé · réseau · https://a.b/2");
    expect(describeAccess({ ...entry(3), kind: "process", target: "git --version" })).toBe("programme · git --version");
    for (let i = 0; i < ACCESS_LOG_SIZE + 5; i++) log = withAccess(log, entry(10 + i));
    expect(log).toHaveLength(ACCESS_LOG_SIZE);
    expect(log[0].time).toBe(10 + ACCESS_LOG_SIZE + 4);
  });

  it("droits réseau, programme et secrets reconnus dans le manifeste", () => {
    const m = parseManifest("acme.x", "atlas", { main: "x.wasm", permissions: ["net:api.github.com", "process:g++", "process:git", "secrets", "net:localhost", "process:../x"] });
    expect(m.permissions).toEqual(["net:api.github.com", "process:g++", "process:git", "secrets"]);
  });

  it("lit les langages analysés, seulement avec du code", () => {
    const m = parseManifest("a.b", "atlas", { main: "x.wasm", contributes: { diagnostics: ["markdown", "markdown", "*", "pas bon", 3] } });
    expect(m.diagnostics).toEqual(["markdown", "*"]);
    expect(parseManifest("a.b", "atlas", { contributes: { diagnostics: ["markdown"] } }).diagnostics).toEqual([]);
    expect(diagnosesLanguage(["markdown"], "markdown")).toBe(true);
    expect(diagnosesLanguage(["markdown"], "rust")).toBe(false);
    expect(diagnosesLanguage(["*"], "rust")).toBe(true);
    expect(diagnosesLanguage(["*"], undefined)).toBe(false);
  });

  it("donne le chemin relatif au projet, ou null hors du projet", () => {
    expect(projectRelative("C:\\p\\app", "C:\\p\\app\\src\\a.md")).toBe("src/a.md");
    expect(projectRelative("C:/p/app/", "c:/P/App/a.md")).toBe("a.md");
    expect(projectRelative("/home/p", "/home/p/a.md")).toBe("a.md");
    expect(projectRelative("/home/p", "/home/P/a.md")).toBeNull();
    expect(projectRelative("/home/p", "/home/pp/a.md")).toBeNull();
    expect(projectRelative("/home/p", "/home/p")).toBeNull();
    expect(projectRelative("/home/p", "/home/p/../x")).toBeNull();
    expect(projectRelative(null, "/home/p/a.md")).toBeNull();
  });
});

describe("plugins Claude Code des extensions", () => {
  it("lit le dossier du plugin et ajoute le droit claude, avec ou sans code", () => {
    const sansCode = parseManifest("acme.revue", "atlas", { contributes: { claude: { plugin: "./claude/" } } });
    expect(sansCode.claudePlugin).toBe("claude");
    expect(sansCode.permissions).toEqual(["claude"]);
    const avecCode = parseManifest("acme.revue", "atlas", { main: "x.wasm", permissions: ["workspace:read", "claude"], contributes: { claude: { plugin: "claude" } } });
    expect(avecCode.permissions).toEqual(["workspace:read", "claude"]);
    for (const plugin of ["../hors", "/abs", "C:/x", 3, ""]) expect(parseManifest("a.b", "atlas", { contributes: { claude: { plugin } } }).claudePlugin).toBeUndefined();
    expect(parseManifest("a.b", "vsix", { contributes: { claude: { plugin: "claude" } } }).claudePlugin).toBeUndefined();
    expect(parseManifest("a.b", "atlas", { permissions: ["secrets"] }).permissions).toEqual([]);
    expect(describePermission("claude")).toMatch(/Claude Code/);
  });

  it("décrit le contenu et repère ce qui s'exécute sur la machine", () => {
    const base = { name: "revue", description: "", commands: [], agents: [], skills: [], mcpServers: [], hooks: [], programs: [], dir: "/x" };
    const p = { ...base, commands: ["todo", "git:log"], agents: ["relecteur"], skills: ["a", "b"], mcpServers: [{ name: "docs", target: "https://docs.example.com/mcp" }] };
    expect(claudePluginLines(p)).toEqual([
      "• commandes : /revue:todo, /revue:git:log",
      "• agent : relecteur",
      "• compétences : a, b",
      "• serveur MCP : docs (https://docs.example.com/mcp)",
    ]);
    expect(claudePluginLines(base)).toEqual([]);
    expect(claudePluginRunsPrograms(p)).toBe(false);
    expect(claudePluginRunsPrograms({ ...base, mcpServers: [{ name: "base", target: "node" }] })).toBe(true);
    expect(claudePluginRunsPrograms({ ...base, hooks: ["PreToolUse"] })).toBe(true);
    expect(claudePluginRunsPrograms({ ...base, programs: ["bin/outil"] })).toBe(true);
  });

  it("rédige l'accord demandé avant le chargement", () => {
    const base = { name: "revue", description: "", commands: ["marqueurs"], agents: [], skills: [], mcpServers: [], hooks: [], programs: [], dir: "/x" };
    const plugin = consentMessage({ displayName: "Revue", version: "0.1.0", permissions: ["claude"] }, base);
    expect(plugin.warning).toBe(false);
    expect(plugin.message).toBe("Revue 0.1.0\n\nAjoute à Claude Code (plugin « revue », à la prochaine conversation) :\n• commande : /revue:marqueurs\n\nDroits révocables dans Paramètres › Extensions.");
    const hooks = consentMessage({ displayName: "R", version: "1", main: "r.wasm", permissions: ["workspace:read", "claude"] }, { ...base, hooks: ["PreToolUse"] });
    expect(hooks.warning).toBe(true);
    expect(hooks.message).toContain("Exécute du code isolé (WebAssembly) et demande à :\n• lire les fichiers du projet\n");
    expect(hooks.message).toContain("hors du bac à sable");
    expect(consentMessage({ displayName: "C", version: "1", main: "c.wasm", permissions: [] }).message).toContain("sans accès à vos fichiers");
  });
});

describe("fournisseurs de contexte des extensions", () => {
  it("lit contributes.contextProviders", () => {
    expect(
      parseContextProviders([
        { name: "Jira", description: "Tickets", command: "acme.jira", argument: "clé du ticket" },
        { name: "jira", description: "doublon", command: "acme.autre" },
        { name: "terminal", description: "réservé", command: "acme.t" },
        { name: "db schema", description: "espace", command: "acme.db" },
        { name: "logs", command: "sans-point" },
        { name: "logs", command: "acme.logs" },
      ]),
    ).toEqual([
      { name: "jira", description: "Tickets", command: "acme.jira", argument: "clé du ticket" },
      { name: "logs", description: "logs", command: "acme.logs" },
    ]);
    expect(parseContextProviders({ name: "x" })).toEqual([]);
    const m = parseManifest("acme.x", "atlas", { contributes: { contextProviders: [{ name: "x", command: "acme.x" }] } });
    expect(m.contextProviders).toEqual([]); // sans composant, rien pour répondre
    expect(parseManifest("acme.x", "atlas", { main: "x.wasm", contributes: { contextProviders: [{ name: "x", command: "acme.x" }] } }).contextProviders).toHaveLength(1);
  });

  it("met en forme la réponse du composant", () => {
    expect(providedContext("ligne 1", "@jira:P-1", "Jira")).toEqual({ title: "Contexte @jira:P-1, fourni par Jira :", body: "ligne 1" });
    expect(providedContext({ title: "Ticket P-1", body: "x", lang: "md" }, "@jira:P-1", "Jira")).toEqual({ title: "Ticket P-1, fourni par Jira :", body: "x", lang: "md" });
    expect(providedContext({ body: "x", lang: "pas un langage !" }, "@j", "J")).toEqual({ title: "Contexte @j, fourni par J :", body: "x" });
    expect(providedContext(null, "@j", "J")).toBeNull();
    expect(providedContext("  ", "@j", "J")).toBeNull();
    expect(providedContext(42, "@j", "J")).toBeUndefined();
    expect(providedContext({ title: "t" }, "@j", "J")).toBeUndefined();
    expect(providedContext("a".repeat(MAX_PROVIDED_CHARS + 5), "@j", "J")?.body.endsWith("… (tronqué)")).toBe(true);
  });
});

describe("vérifications du lot de modifications de Claude", () => {
  it("lit contributes.agentChecks", () => {
    expect(
      parseAgentChecks([
        { id: "acme.licences", title: "Licences", command: "acme.checkLicences" },
        { id: "acme.licences", title: "doublon", command: "acme.x" },
        { id: "acme.sans-titre", command: "acme.x" },
        { id: "sans-point", title: "T", command: "acme.x" },
      ]),
    ).toEqual([{ id: "acme.licences", title: "Licences", command: "acme.checkLicences" }]);
    expect(parseManifest("a.b", "atlas", { contributes: { agentChecks: [{ id: "a.c", title: "T", command: "a.c" }] } }).agentChecks).toEqual([]);
  });

  it("garde les constats sur les fichiers vérifiés", () => {
    const files = ["src/a.ts", "docs/b.md"];
    expect(
      parseFindings(
        [
          { path: "src/a.ts", line: 3, severity: "error", message: " Licence absente " },
          { path: "docs\\b.md", message: "Marqueur", severity: "bizarre", line: -1 },
          { path: "ailleurs.ts", message: "hors du lot" },
          { path: "src/a.ts", message: "" },
        ],
        files,
      ),
    ).toEqual([
      { path: "src/a.ts", line: 3, severity: "error", message: "Licence absente" },
      { path: "docs/b.md", severity: "warning", message: "Marqueur" },
    ]);
    expect(parseFindings({ path: "src/a.ts" }, files)).toBeNull();
    expect(parseFindings(Array.from({ length: 300 }, () => ({ path: "src/a.ts", message: "m" })), files)).toHaveLength(MAX_FINDINGS);
  });

  it("prépare la demande de correction", () => {
    expect(checksPrompt([{ title: "Licences", findings: [] }])).toBe("");
    expect(
      checksPrompt([
        { title: "Licences", findings: [{ path: "src/a.ts", line: 0, severity: "error", message: "Licence absente" }] },
        { title: "Marqueurs", findings: [{ path: "b.md", severity: "info", message: "TODO" }] },
      ]),
    ).toBe(
      "Les vérifications des extensions signalent ces points dans tes modifications :\n- src/a.ts:1 [Licences, erreur] Licence absente\n- b.md [Marqueurs, info] TODO\nCorrige-les, ou explique pourquoi ils n'en sont pas.",
    );
  });
});

describe("actions Claude des extensions", () => {
  it("lit contributes.claudeActions", () => {
    expect(
      parseClaudeActions([
        { title: "Revue sécurité", prompt: "Relis {name}", languages: ["rust", "pas un langage !"] },
        { replaces: "tests", prompt: "Tests Vitest de {name}", languages: ["typescript"], workspaceContains: ["vitest.config.ts", "src/*.ts"] },
        { title: "Sans message" },
        { replaces: "autre", prompt: "x" },
      ]),
    ).toEqual([
      { title: "Revue sécurité", prompt: "Relis {name}", languages: ["rust"], workspaceContains: [] },
      { title: "Écrire les tests", prompt: "Tests Vitest de {name}", languages: ["typescript"], workspaceContains: ["vitest.config.ts"], replaces: "tests" },
    ]);
    // Déclaratives : pas besoin de composant ; pas pour les paquets VS Code.
    expect(parseManifest("a.b", "atlas", { contributes: { claudeActions: [{ title: "T", prompt: "p" }] } }).claudeActions).toHaveLength(1);
    expect(parseManifest("a.b", "vsix", { contributes: { claudeActions: [{ title: "T", prompt: "p" }] } }).claudeActions).toEqual([]);
  });

  it("filtre par langage et par framework", () => {
    const a = { languages: ["typescript"], workspaceContains: ["vitest.config.ts"] };
    expect(claudeActionApplies(a, "typescript", ["package.json", "Vitest.config.ts"])).toBe(true);
    expect(claudeActionApplies(a, "typescript", ["package.json"])).toBe(false);
    expect(claudeActionApplies(a, "rust", ["vitest.config.ts"])).toBe(false);
    expect(claudeActionApplies({ languages: [], workspaceContains: [] }, undefined, [])).toBe(true);
  });

  it("remplit le message", () => {
    const c = { rel: "src/a.ts", name: "somme", kind: "fonction", startLine: 3, endLine: 5 };
    expect(fillClaudePrompt("Relis la {kind} {name} ({file}:{lines}, {language}) :\n{code}\nFin.", c, "typescript", "CODE")).toBe(
      "Relis la fonction somme (src/a.ts:3-5, typescript) :\nCODE\nFin.",
    );
    expect(fillClaudePrompt("Relis {name} {inconnu}", { ...c, endLine: 3 }, undefined, "CODE")).toBe("Relis somme {inconnu}\n\nCODE");
  });
});

describe("outils Claude accordés par une extension", () => {
  it("ajoute un droit par outil valide, seulement avec un plugin", () => {
    const m = parseManifest("acme.revue", "atlas", { contributes: { claude: { plugin: "claude", allowedTools: ["docs", "docs__search", "mcp__x__y", "a b", "*"] } } });
    expect(m.permissions).toEqual(["claude", "claude-tool:docs", "claude-tool:docs__search"]);
    const sans = parseManifest("acme.revue", "atlas", { contributes: { claude: { allowedTools: ["docs"] } } });
    expect(sans.permissions).toEqual([]);
  });
  it("décrit le droit et l'affiche dans la demande de consentement", () => {
    expect(describePermission("claude-tool:docs")).toContain("serveur MCP « docs »");
    expect(describePermission("claude-tool:docs__search")).toContain("l'outil « search »");
    const m = parseManifest("acme.revue", "atlas", { contributes: { claude: { plugin: "claude", allowedTools: ["docs__search"] } } });
    const { message } = consentMessage(m, { name: "revue", description: "", commands: [], agents: [], skills: [], hooks: [], programs: [], mcpServers: [{ name: "docs", target: "node docs.js" }], dir: "x" } as never);
    expect(message).toContain("l'outil « search »");
  });
  it("ne couvre que les outils du plugin et du serveur nommés", () => {
    expect(pluginToolAllowed("mcp__plugin_revue_docs__search", "revue", ["docs"])).toBe(true);
    expect(pluginToolAllowed("mcp__plugin_revue_docs__search", "revue", ["docs__search"])).toBe(true);
    expect(pluginToolAllowed("mcp__plugin_revue_docs__delete", "revue", ["docs__search"])).toBe(false);
    expect(pluginToolAllowed("mcp__plugin_revue_docs-admin__x", "revue", ["docs"])).toBe(false);
    expect(pluginToolAllowed("mcp__plugin_autre_docs__search", "revue", ["docs"])).toBe(false);
    expect(pluginToolAllowed("mcp__docs__search", "revue", ["docs"])).toBe(false);
    expect(pluginToolAllowed("Bash", "revue", ["docs"])).toBe(false);
  });
});

describe("index Git des extensions", () => {
  const sha = "ab".repeat(32);
  const raw = {
    extensions: [
      {
        id: "Acme.Hello",
        displayName: "Bonjour",
        description: "Exemple",
        categories: ["Exemples"],
        repository: "javascript:alert(1)",
        versions: [
          { version: "0.3.0", url: "https://x/0.3.0.atlasx", sha256: sha, signature: "s", engine: ">=0.3.0" },
          { version: "0.10.0", url: "https://x/0.10.0.atlasx", sha256: sha, signature: "s", engine: ">=0.9.0" },
          { version: "0.4.0", url: "https://x/0.4.0.atlasx", sha256: sha, signature: "s", engine: ">=0.4.0" },
          { version: "0.5.0", url: "https://x/0.5.0.atlasx", sha256: "court" },
          { version: "0.6.0", url: "https://x/0.6.0.atlasx", sha256: sha },
        ],
      },
      { id: "acme.hello", versions: [{ version: "9.0.0", url: "https://x", sha256: sha, signature: "s" }] },
      { id: "../evil", versions: [{ version: "1.0.0", url: "https://x", sha256: sha, signature: "s" }] },
      { id: "acme.vide", versions: [] },
    ],
  };
  it("lit les entrées valides, versions de la plus récente à la plus ancienne", () => {
    const list = parseExtensionIndex(raw);
    expect(list.map((e) => e.id)).toEqual(["acme.hello"]);
    expect(list[0].versions.map((v) => v.version)).toEqual(["0.10.0", "0.4.0", "0.3.0"]);
    expect(list[0]).toMatchObject({ publisher: "acme", displayName: "Bonjour", repository: undefined, categories: ["Exemples"] });
    expect(parseExtensionIndex(null)).toEqual([]);
  });
  it("propose la plus récente version compatible", () => {
    const [e] = parseExtensionIndex(raw);
    expect(compareVersions("0.10.0", "0.9.1")).toBeGreaterThan(0);
    expect(latestCompatible(e, "0.4.2")?.version).toBe("0.4.0");
    expect(latestCompatible(e, "0.2.0")).toBeUndefined();
    expect(indexUpdate(e, "0.3.0", "0.4.2")?.version).toBe("0.4.0");
    expect(indexUpdate(e, "0.4.0", "0.4.2")).toBeUndefined();
    expect(indexUpdate(e, "0.3.0", "0.9.0")?.version).toBe("0.10.0");
  });
});

describe("liste de blocage de l'index", () => {
  const list = parseBlocklist({ blocklist: [{ id: "Acme.Bad", reason: "vole les jetons" }, { id: "acme.old", versions: ["1.0.0"], reason: "faille" }, { id: "" }, { reason: "x" }] });
  it("bloque toutes les versions, ou celles nommées", () => {
    expect(list.map((b) => b.id)).toEqual(["acme.bad", "acme.old"]);
    expect(blockReason(list, "acme.bad", "9.9.9")).toBe("vole les jetons");
    expect(blockReason(list, "acme.old", "1.0.0")).toBe("faille");
    expect(blockReason(list, "acme.old", "1.0.1")).toBeUndefined();
    expect(blockReason(list, "acme.autre", "1.0.0")).toBeUndefined();
    expect(parseBlocklist(null)).toEqual([]);
  });
});

describe("fiche détaillée du catalogue", () => {
  it("garde les droits connus, ajoute celui du plugin Claude, filtre les captures", () => {
    const d = parseIndexDetails({ readme: "# R", permissions: ["workspace:read", "root:all", 3], contributes: ["claude", "themes"], main: true, license: "MIT", screenshots: ["https://x/a.png", "http://x/b.png", "javascript:x"], warnings: ["demande le terminal", 4] });
    expect(d).toEqual({ readme: "# R", permissions: ["workspace:read", "claude"], contributes: ["claude", "themes"], main: true, license: "MIT", screenshots: ["https://x/a.png"], warnings: ["demande le terminal"] });
    expect(parseIndexDetails(null)).toMatchObject({ readme: "", permissions: [], main: false });
  });
});

describe("mises à jour depuis Open VSX", () => {
  it("ne propose que les extensions venues d'Open VSX, pour une version plus récente et valide", () => {
    const list = [
      { id: "a.vsx", version: "1.2.0", source: "open-vsx" },
      { id: "b.vsx", version: "2.0.0", source: "open-vsx" },
      { id: "c.local", version: "1.0.0" },
      { id: "d.vsx", version: "1.0.0", source: "open-vsx" },
    ];
    const pending = openVsxPending(list, { "a.vsx": "1.10.0", "b.vsx": "2.0.0", "c.local": "9.0.0", "d.vsx": "pas une version" });
    expect(pending.map((u) => [u.ext.id, u.version])).toEqual([["a.vsx", "1.10.0"]]);
    expect(openVsxPending(list, {})).toEqual([]);
  });
});

describe("serveurs MCP et compétences du catalogue", () => {
  it("lit l'inventaire du plugin et le résume", () => {
    const inv = parseClaudeInventory({ mcpServers: ["docs"], skills: ["a", "b c", 3], commands: ["revue:rapide"], agents: [] })!;
    expect(inv).toEqual({ mcpServers: ["docs"], skills: ["a"], commands: ["revue:rapide"], agents: [] });
    expect(claudeSummary(inv)).toBe("MCP : docs · compétences : a · commandes : /revue:rapide");
    expect(parseClaudeInventory({ skills: [] })).toBeUndefined();
    expect(parseClaudeInventory("x")).toBeUndefined();
  });
});

describe("parseOpenVsxDetails", () => {
  it("lit la fiche et ce qu'Atlas utiliserait du paquet", () => {
    const d = parseOpenVsxDetails("acme.theme", {
      meta: {
        displayName: "Thème Acme",
        description: "Un thème",
        version: "1.2.0",
        namespace: "acme",
        verified: true,
        license: "MIT",
        downloadCount: 1234,
        averageRating: 4.5,
        reviewCount: 3,
        repository: "https://github.com/acme/theme.git",
        homepage: "javascript:alert(1)",
        categories: ["Themes"],
        timestamp: "2026-01-02T03:04:05Z",
        allVersions: { latest: "", "1.1.0": "", "1.10.0": "", "1.2.0": "" },
        files: { icon: "https://open-vsx.org/api/acme/theme/1.2.0/file/icon.png" },
      },
      manifest: { name: "theme", publisher: "acme", main: "./out/extension.js", contributes: { themes: [{ label: "Acme", uiTheme: "vs-dark", path: "./themes/acme.json" }] } },
      readme: "# Acme",
    });
    expect(d).toMatchObject({ displayName: "Thème Acme", publisher: "acme", verified: true, downloads: 1234, rating: 4.5, repository: "https://github.com/acme/theme", homepage: "", versions: ["1.10.0", "1.2.0", "1.1.0"], readme: "# Acme" });
    expect(d.icon).toContain("icon.png");
    expect(d.manifest?.themes).toHaveLength(1);
    expect(d.manifest?.unsupported).toContain("code de l'extension");
  });

  it("garde la fiche sans manifeste ni icône douteuse", () => {
    const d = parseOpenVsxDetails("acme.x", { meta: { name: "x", files: { icon: "https://ailleurs.example/i.png" } }, manifest: null });
    expect(d.displayName).toBe("x");
    expect(d.icon).toBeUndefined();
    expect(d.manifest).toBeNull();
    expect(() => parseOpenVsxDetails("acme.x", { meta: { error: "introuvable" } })).toThrow("introuvable");
  });
});

describe("catégories", () => {
  it("classe une extension installée d'après ce qu'elle apporte", () => {
    const theme = parseManifest("a.t", "vsix", { contributes: { themes: [{ label: "T", path: "t.json" }], snippets: [{ language: "js", path: "s.json" }] } });
    expect(manifestCategories(theme)).toEqual(["themes", "snippets"]);
    const code = parseManifest("a.c", "atlas", { main: "c.wasm", contributes: { languages: [{ id: "x", extensions: [".x"] }], contextProviders: [{ name: "m", description: "d", command: "a.mention" }] } });
    expect(manifestCategories(code)).toEqual(["languages", "claude", "code"]);
    expect(manifestCategories(parseManifest("a.v", "vsix", {}))).toEqual([]);
  });

  it("classe une extension du catalogue d'après ses catégories et son inventaire Claude", () => {
    const base = { id: "a.b", displayName: "B", description: "", publisher: "a", versions: [{ version: "1.0.0" }] };
    expect(indexCategories({ ...base, categories: ["Thèmes", "Langages"] })).toEqual(["themes", "languages"]);
    expect(indexCategories({ ...base, categories: ["Exemples"], claude: { mcpServers: [], skills: ["s"], commands: [], agents: [] } })).toEqual(["claude"]);
    expect(indexCategories({ ...base, categories: ["Exemples"] })).toEqual([]);
  });
});

describe("autoUpdatable", () => {
  const atlas = (raw: object) => parseManifest("a.b", "atlas", raw);
  const next = (permissions: string[], main = true, contributes: string[] = []) => ({ permissions, main, contributes });

  it("met à jour sans demander quand rien de nouveau n'est demandé", () => {
    const e = atlas({ main: "x.wasm", permissions: ["workspace:read"] });
    expect(autoUpdatable(e, ["workspace:read"], next(["workspace:read"]))).toBe(true);
    expect(autoUpdatable(atlas({}), undefined, next([], false))).toBe(true);
  });

  it("attend la fiche pour un nouveau droit, un code jamais autorisé ou des serveurs de langage", () => {
    const e = atlas({ main: "x.wasm", permissions: ["workspace:read"] });
    expect(autoUpdatable(e, ["workspace:read"], next(["workspace:read", "net:example.com"]))).toBe(false);
    expect(autoUpdatable(e, undefined, next([]))).toBe(false);
    expect(autoUpdatable(e, ["workspace:read"], next(["workspace:read"], true, ["languageServers"]))).toBe(false);
    const server = atlas({ contributes: { languageServers: [{ name: "s", command: "s", languages: { x: "x" } }] } });
    expect(autoUpdatable(server, [], next([], false))).toBe(false);
  });

  it("met à jour une extension VS Code d'Open VSX", () => {
    expect(autoUpdatable(parseManifest("a.t", "vsix", { contributes: { themes: [{ label: "T", path: "t.json" }] } }), undefined, null)).toBe(true);
    expect(autoUpdatable(atlas({ main: "x.wasm" }), [], null)).toBe(false);
  });
});
