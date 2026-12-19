// @vitest-environment node
// Logique pure (sans DOM) : paramètres, fins de ligne, chemins, recherche floue.
import { describe, expect, it } from "vitest";
import { fuzzy, rank } from "./fuzzy";
import { baseName, norm, parentOf, resolveRelative } from "./paths";
import { chainAt } from "./symbols";
import { applyEdit, contextTokens, diagnosticPrompt, editTarget, formatTokens, proposedAfter, selectionPrompt } from "./claudeLogic";
import { adapterFor, dapError, toggleLine } from "./debugLogic";
import { lspSnippetToCodeMirror, parseSnippets, pathQuery } from "./completionLogic";
import { decodeSemanticTokens } from "./semanticLogic";
import { DEFAULTS, parseJsonc, sanitize, setJsoncValue, stepZoom } from "./settings";
import { fileIcon } from "./fileIcons";
import { detectEol, normalizeEol } from "./text";

describe("parseJsonc", () => {
  it("ignore les commentaires et les virgules finales, pas le contenu des chaînes", () => {
    const text = `{
      // commentaire
      "a": 1, /* bloc */
      "url": "http://exemple.fr/*pas un commentaire*/",
      "s": "guillemet \\" puis // texte",
      "list": [1, 2,],
    }`;
    expect(parseJsonc(text)).toEqual({
      a: 1,
      url: "http://exemple.fr/*pas un commentaire*/",
      s: 'guillemet " puis // texte',
      list: [1, 2],
    });
  });

  it("lève une erreur sur un JSON invalide", () => {
    expect(() => parseJsonc("{ a: 1 }")).toThrow();
  });
});

describe("sanitize", () => {
  it("garde les clés connues et bien typées, borne les nombres", () => {
    const s = sanitize({ "editor.fontSize": 200, "editor.tabSize": "4", "editor.wordWrap": true, inconnu: 1 });
    expect(s["editor.fontSize"]).toBe(40);
    expect(s["editor.tabSize"]).toBe(DEFAULTS["editor.tabSize"]);
    expect(s["editor.wordWrap"]).toBe(true);
    expect(s).not.toHaveProperty("inconnu");
  });

  it("rejette une valeur d'enregistrement automatique inconnue", () => {
    expect(sanitize({ "files.autoSave": "toujours" })["files.autoSave"]).toBe("off");
    expect(sanitize(null)).toEqual(DEFAULTS);
  });
});

describe("setJsoncValue", () => {
  const file = `{
  // Paramètres
  "editor.fontSize": 13,
  "editor.wordWrap": false,
  "files.autoSave": "off"
}
`;

  it("remplace une valeur en gardant les commentaires", () => {
    const next = setJsoncValue(file, "editor.wordWrap", true);
    expect(next).toContain("// Paramètres");
    expect(next).toContain('"editor.wordWrap": true,');
    expect(parseJsonc(next)).toMatchObject({ "editor.fontSize": 13, "editor.wordWrap": true });
  });

  it("remplace la dernière valeur, chaîne comprise", () => {
    const next = setJsoncValue(file, "files.autoSave", "afterDelay");
    expect(parseJsonc(next)).toMatchObject({ "files.autoSave": "afterDelay" });
  });

  it("ajoute une clé absente avant l'accolade fermante", () => {
    const next = setJsoncValue(file, "terminal.fontSize", 15);
    expect(parseJsonc(next)).toMatchObject({ "terminal.fontSize": 15, "files.autoSave": "off" });
    expect(parseJsonc(setJsoncValue("{}", "a", 1))).toEqual({ a: 1 });
  });

  it("remplace un tableau ou un objet entier", () => {
    const text = `{
  "extensions.disabled": ["a.b", "c.d"],
  "extensions.granted": { "x.y": ["workspace:read", "workspace:write"], "z.w": [] }, // accordés
  "editor.fontSize": 13
}`;
    let next = setJsoncValue(text, "extensions.disabled", ["e.f"]);
    next = setJsoncValue(next, "extensions.granted", { "x.y": ["workspace:read"] });
    expect(next).toContain("// accordés");
    expect(parseJsonc(next)).toEqual({ "extensions.disabled": ["e.f"], "extensions.granted": { "x.y": ["workspace:read"] }, "editor.fontSize": 13 });
  });

  it("ignore une clé de même nom dans un objet imbriqué", () => {
    const text = `{ "a": { "b": 1 }, "b": 2 }`;
    expect(parseJsonc(setJsoncValue(text, "b", 3))).toEqual({ a: { b: 1 }, b: 3 });
    expect(parseJsonc(setJsoncValue(`{ "a": { "b": 1 } }`, "b", 3))).toEqual({ a: { b: 1 }, b: 3 });
  });

  it("retire une clé avec undefined", () => {
    expect(parseJsonc(setJsoncValue(file, "editor.wordWrap", undefined))).toEqual({ "editor.fontSize": 13, "files.autoSave": "off" });
    const last = setJsoncValue(file, "files.autoSave", undefined);
    expect(parseJsonc(last)).toEqual({ "editor.fontSize": 13, "editor.wordWrap": false });
    expect(last).toContain("// Paramètres");
    expect(setJsoncValue(file, "absent", undefined)).toBe(file);
    expect(parseJsonc(setJsoncValue(`{ "a": [1, 2] }`, "a", undefined))).toEqual({});
  });

  it("ne confond pas une clé avec une autre qui la contient", () => {
    const text = `{ "editor.fontSize": 13, "terminal.editor.fontSize": 9 }`;
    expect(parseJsonc(setJsoncValue(text, "editor.fontSize", 20))).toEqual({
      "editor.fontSize": 20,
      "terminal.editor.fontSize": 9,
    });
  });
});

describe("fins de ligne", () => {
  it("détecte la convention dominante", () => {
    expect(detectEol("a\r\nb\r\nc\n")).toBe("\r\n");
    expect(detectEol("a\nb\nc\r\n")).toBe("\n");
    expect(detectEol("seule ligne", "\n")).toBe("\n");
    expect(detectEol("seule ligne", "\r\n")).toBe("\r\n");
  });

  it("normalise en LF", () => {
    expect(normalizeEol("a\r\nb\rc\n")).toBe("a\nb\nc\n");
  });
});

describe("chemins", () => {
  it("compare quel que soit le séparateur", () => {
    expect(norm("C:\\Users\\moi\\projet\\")).toBe("C:/Users/moi/projet");
    expect(parentOf("C:\\a\\b.rs")).toBe("C:/a");
    expect(baseName("C:\\a\\b.rs")).toBe("b.rs");
  });
  it("résout un lien relatif avec les séparateurs d'origine", () => {
    expect(resolveRelative("C:\\p\\docs\\a.md", "../src/main.rs")).toBe("C:\\p\\src\\main.rs");
    expect(resolveRelative("/home/u/p/README.md", "./docs/x.md")).toBe("/home/u/p/docs/x.md");
  });
});

describe("fil d'Ariane", () => {
  const range = (a: number, b: number, c: number, d: number) => ({ start: { line: a, character: b }, end: { line: c, character: d } });
  it("suit les DocumentSymbol imbriqués", () => {
    const tree = [
      { name: "A", kind: 5, range: range(0, 0, 10, 0), children: [{ name: "m", kind: 6, range: range(2, 2, 4, 3), selectionRange: range(2, 6, 2, 7) }] },
      { name: "B", kind: 5, range: range(11, 0, 12, 0) },
    ];
    expect(chainAt(tree, { line: 3, character: 0 }).map((c) => c.label)).toEqual(["A", "m"]);
    expect(chainAt(tree, { line: 3, character: 0 })[1]).toMatchObject({ line: 3, column: 6, kind: "méthode" });
    expect(chainAt(tree, { line: 13, character: 0 })).toEqual([]);
  });
  it("ordonne les SymbolInformation à plat par imbrication", () => {
    const flat = [
      { name: "f", kind: 12, location: { uri: "", range: range(2, 0, 3, 0) } },
      { name: "M", kind: 2, location: { uri: "", range: range(0, 0, 9, 0) } },
    ];
    expect(chainAt(flat, { line: 2, character: 4 }).map((c) => c.label)).toEqual(["M", "f"]);
  });
});

describe("fuzzy", () => {
  it("exige les caractères dans l'ordre", () => {
    expect(fuzzy("mrs", "src/main.rs")).not.toBeNull();
    expect(fuzzy("srm", "main.rs")).toBeNull();
  });

  it("préfère le nom de fichier et les correspondances contiguës", () => {
    const files = ["docs/app/notes.md", "src/app.tsx", "src/lib/apply.ts"];
    expect(rank(files, "app", (f) => f)[0].item).toBe("src/app.tsx");
  });
});

describe("URI LSP", () => {
  it("convertit un chemin Windows dans les deux sens", async () => {
    const { fromUri, toUri } = await import("./uri");
    expect(toUri("C:\\Users\\moi\\mon projet\\a#b.ts")).toBe("file:///C:/Users/moi/mon%20projet/a%23b.ts");
    expect(fromUri("file:///c%3A/Users/moi/mon%20projet/a%23b.ts")).toBe("C:\\Users\\moi\\mon projet\\a#b.ts");
    expect(fromUri(toUri("D:\\x\\é.rs"))).toBe("D:\\x\\é.rs");
  });

  it("garde les chemins Unix", async () => {
    const { fromUri, toUri } = await import("./uri");
    expect(toUri("/home/moi/src/main.rs")).toBe("file:///home/moi/src/main.rs");
    expect(fromUri("file:///home/moi/src/main.rs")).toBe("/home/moi/src/main.rs");
  });
});

describe("lsp.servers", () => {
  it("garde les serveurs valides et normalise les extensions", () => {
    const s = sanitize({
      "lsp.servers": {
        Vue: { command: " vue-language-server ", args: ["--stdio", 3], extensions: [".Vue"] },
        Cassé: { command: "", extensions: ["x"] },
        SansExt: { command: "srv" },
      },
    });
    expect(s["lsp.servers"]).toEqual({
      Vue: { command: "vue-language-server", args: ["--stdio"], extensions: ["vue"], languageId: undefined },
    });
    expect(sanitize({ "lsp.servers": [] })["lsp.servers"]).toEqual({});
    expect(sanitize({})["lsp.enabled"]).toBe(true);
  });
});

describe("Claude", () => {
  it("applique Edit, MultiEdit et Write proposés", () => {
    expect(applyEdit("a b a", { old_string: "a", new_string: "x" })).toBe("x b a");
    expect(applyEdit("a b a", { old_string: "a", new_string: "x", replace_all: true })).toBe("x b x");
    expect(applyEdit("", { old_string: "", new_string: "neuf" })).toBe("neuf");
    expect(proposedAfter("MultiEdit", { edits: [{ old_string: "1", new_string: "2" }, { old_string: "2", new_string: "3" }] }, "1")).toBe("3");
    expect(proposedAfter("Write", { content: "x" }, null)).toBe("x");
    expect(proposedAfter("Bash", {}, "x")).toBeNull();
    expect(editTarget("Edit", { file_path: "/p/a.ts" })).toBe("/p/a.ts");
    expect(editTarget("Bash", { command: "ls" })).toBeNull();
  });
  it("compte le contexte et formate les jetons", () => {
    expect(contextTokens({ input_tokens: 10, cache_read_input_tokens: 40000, cache_creation_input_tokens: 2000, output_tokens: 500 })).toBe(42510);
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(1234)).toBe("1,2 k");
    expect(formatTokens(42510)).toBe("43 k");
  });
  it("cite une sélection avec une clôture plus longue que son contenu", () => {
    const p = selectionPrompt("src/a.md", 3, 5, "md", "```js\nx\n```");
    expect(p.startsWith("Dans `src/a.md` (lignes 3-5) :\n````md\n")).toBe(true);
    expect(diagnosticPrompt("a.rs", 7, "type incompatible", "rustc")).toContain("ligne 7 (rustc)");
  });
});

describe("Débogueur", () => {
  it("bascule un point d'arrêt en gardant les lignes triées", () => {
    expect(toggleLine([3, 10], 7)).toEqual([3, 7, 10]);
    expect(toggleLine([3, 7, 10], 7)).toEqual([3, 10]);
  });

  it("choisit l'adaptateur d'après l'extension et prépare launch", () => {
    expect(adapterFor("C:\p\main.PY")?.type).toBe("python");
    expect(adapterFor("a.cob")).toBeUndefined();
    expect(adapterFor("/p/main.py")!.launch("/p/main.py", "/p")).toMatchObject({ request: "launch", program: "/p/main.py", cwd: "/p" });
  });

  it("formate les erreurs DAP", () => {
    expect(dapError({ body: { error: { format: "Fichier {f} introuvable", variables: { f: "a.py" } } } })).toBe("Fichier a.py introuvable");
    expect(dapError({ message: "échec" })).toBe("échec");
  });
});

describe("Snippets LSP → CodeMirror", () => {
  const cm = lspSnippetToCodeMirror;
  it("convertit tabulations, défauts, choix et position finale", () => {
    expect(cm("foo($1, ${2:b})$0")).toBe("foo(${1}, ${2:b})${0}");
    expect(cm("${1|public,private|} function")).toBe("${1:public} function");
    expect(cm("log(${1})")).toBe("log(${1})");
  });

  it("échappe les accolades littérales et les caractères échappés", () => {
    expect(cm("if (${1:x}) {\n\t$0\n}")).toBe("if (${1:x}) \\{\n\t${0}\n\\}");
    expect(cm("\\$var = ${1:1};")).toBe("$var = ${1:1};");
    expect(cm("a\\}b")).toBe("a\\}b");
  });

  it("aplatit les défauts imbriqués ou illisibles pour CodeMirror", () => {
    expect(cm("${1:foo(${2:bar})}")).toBe("${1:foo(bar)}");
    expect(cm("${1:{ a }}")).toBe("\\{ a \\}");
    expect(cm("x${TM_FILENAME}y$TM_LINE_INDEX${VAR:def}")).toBe("xydef");
    expect(cm("prix $ 5")).toBe("prix $ 5");
  });
});

describe("Renommage lié des balises HTML", async () => {
  const { EditorState } = await import("@codemirror/state");
  const { html } = await import("@codemirror/lang-html");
  const { ensureSyntaxTree } = await import("@codemirror/language");
  const { linkedTagRename } = await import("./linkedTags");
  const edit = (doc: string, change: { from: number; to?: number; insert?: string }, userEvent = "input.type") => {
    const state = EditorState.create({ doc, extensions: [html(), linkedTagRename] });
    // Analyse complète avant la modification, même sur une machine chargée.
    ensureSyntaxTree(state, state.doc.length, 5000);
    return state.update({ changes: change, userEvent }).state.doc.toString();
  };

  it("répercute la saisie et l'effacement sur la balise jumelle", () => {
    expect(edit("<ul><li>a</li></ul>", { from: 1, to: 3, insert: "ol" })).toBe("<ol><li>a</li></ol>");
    expect(edit("<div>x</div>", { from: 4, insert: "x" })).toBe("<divx>x</divx>");
    expect(edit("<div>x</div>", { from: 8, to: 11 }, "delete.backward")).toBe("<>x</>");
  });

  it("ne touche à rien hors des noms de balise ou sans jumelle", () => {
    expect(edit("<div>x</div>", { from: 5, to: 6, insert: "y" })).toBe("<div>y</div>");
    expect(edit("<br>", { from: 1, to: 3, insert: "hr" })).toBe("<hr>");
    expect(edit("<ul></ul>", { from: 1, to: 3, insert: "ol" }, "input.paste")).toBe("<ol></ol>");
  });
});

describe("Snippets utilisateur", () => {
  it("lit le format VS Code (préfixes et corps en tableau)", () => {
    const raw = {
      Log: { prefix: ["log", "cl"], body: ["console.log($1);", "$0"], description: "Affiche" },
      Seul: { body: "x" },
      Invalide: { prefix: "bad" },
      Rien: 3,
    };
    expect(parseSnippets(raw)).toEqual([
      { name: "Log", prefix: "log", body: "console.log($1);\n$0", description: "Affiche" },
      { name: "Log", prefix: "cl", body: "console.log($1);\n$0", description: "Affiche" },
      { name: "Seul", prefix: "Seul", body: "x", description: undefined },
    ]);
    expect(parseSnippets([1])).toEqual([]);
    expect(parseSnippets(null)).toEqual([]);
  });
});

describe("Complétion des chemins", () => {
  it("repère le dossier et le début du nom dans une chaîne", () => {
    expect(pathQuery('src="./')).toEqual({ dir: "./", partial: "" });
    expect(pathQuery("open('../docs/gu")).toEqual({ dir: "../docs/", partial: "gu" });
    expect(pathQuery("x = `../../a/b/c")).toEqual({ dir: "../../a/b/", partial: "c" });
  });

  it("ignore le reste", () => {
    expect(pathQuery('"src/app')).toBeNull();
    expect(pathQuery("./src")).toBeNull();
    expect(pathQuery('"./a b')).toBeNull();
  });
});

describe("Jetons sémantiques", () => {
  it("décode les positions relatives, types et modificateurs", () => {
    const legend = { tokenTypes: ["class", "parameter", "function"], tokenModifiers: ["declaration", "readonly"] };
    const data = [0, 6, 6, 0, 1, 1, 2, 1, 1, 0, 0, 5, 3, 2, 3, 0, 1, 1, 9, 0];
    expect(decodeSemanticTokens(data, legend)).toEqual([
      { line: 0, character: 6, length: 6, type: "class", modifiers: ["declaration"] },
      { line: 1, character: 2, length: 1, type: "parameter", modifiers: [] },
      { line: 1, character: 7, length: 3, type: "function", modifiers: ["declaration", "readonly"] },
    ]);
  });
});

describe("Zoom de l'interface", () => {
  it("passe d'un palier à l'autre et reste dans les bornes", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(1.2, 1)).toBe(1.25);
    expect(stepZoom(1.2, -1)).toBe(1.1);
    expect(stepZoom(2, 1)).toBe(2);
    expect(stepZoom(0.5, -1)).toBe(0.5);
  });

  it("borne la valeur lue dans settings.json", () => {
    expect(sanitize({ "window.zoom": 7 })["window.zoom"]).toBe(2);
    expect(sanitize({ "window.zoom": 0.1 })["window.zoom"]).toBe(0.5);
  });
});

describe("Icônes de fichiers", () => {
  it("choisit par nom exact, puis par extension", () => {
    expect(fileIcon("package.json").kind).toBe("package");
    expect(fileIcon("Dockerfile").kind).toBe("config");
    expect(fileIcon("pnpm-lock.yaml").kind).toBe("lock");
    expect(fileIcon(".env.local").kind).toBe("config");
    expect(fileIcon("App.TSX")).toEqual({ kind: "code", color: "#3178c6" });
    expect(fileIcon("notes.md").kind).toBe("text");
    expect(fileIcon("sans-extension").kind).toBe("file");
    expect(fileIcon(".bashrc").kind).toBe("file");
  });
});
