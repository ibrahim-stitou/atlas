import { describe, expect, it } from "vitest";
import { explainPrompt, findMentions, mentionQuery, mentionText, splitCodeBlocks, testsPrompt, withContext } from "./claudeLogic";
import { lensTargets } from "./symbols";

describe("Mentions du panneau", () => {
  it("reconnaît les mentions spéciales et les fichiers, sans doublon", () => {
    expect(findMentions("explique @sélection puis @src/a.ts, et @Problèmes. Encore @src/a.ts")).toEqual([
      { kind: "selection" },
      { kind: "file", path: "src/a.ts" },
      { kind: "problems" },
    ]);
    expect(findMentions("@terminal @selection")).toEqual([{ kind: "terminal" }, { kind: "selection" }]);
    expect(findMentions("relis @changements et @diff")).toEqual([{ kind: "changes" }]);
    expect(findMentions('voir @"docs/mon fichier.md"')).toEqual([{ kind: "file", path: "docs/mon fichier.md" }]);
  });

  it("ignore les adresses e-mail et les mots sans chemin", () => {
    expect(findMentions("écris à moi@exemple.fr")).toEqual([]);
    expect(findMentions("@bonjour tout le monde @src/")).toEqual([]);
  });

  it("reconnaît les fournisseurs de contexte des extensions", () => {
    const providers = new Set(["jira", "marqueurs"]);
    expect(findMentions("vois @jira:PROJ-12, @Marqueurs et @\"jira:bug ouvert\" puis @jira:PROJ-12.", providers)).toEqual([
      { kind: "provider", name: "jira", query: "PROJ-12" },
      { kind: "provider", name: "marqueurs", query: "" },
      { kind: "provider", name: "jira", query: "bug ouvert" },
    ]);
    // Sans l'extension, `@jira` n'est rien ; les mentions d'Atlas passent avant.
    expect(findMentions("@jira:PROJ-12 @terminal", new Set())).toEqual([{ kind: "terminal" }]);
    expect(findMentions("@terminal", new Set(["terminal"]))).toEqual([{ kind: "terminal" }]);
  });

  it("détecte la mention en cours de saisie", () => {
    expect(mentionQuery("regarde @sr")).toEqual({ start: 8, query: "sr" });
    expect(mentionQuery("@")).toEqual({ start: 0, query: "" });
    expect(mentionQuery('voir @"docs/mon')).toEqual({ start: 5, query: "docs/mon" });
    expect(mentionQuery("moi@ex")).toBeNull();
    expect(mentionQuery("@src/a.ts ")).toBeNull();
    expect(mentionText("src/a.ts")).toBe("@src/a.ts ");
    expect(mentionText("docs/mon fichier.md")).toBe('@"docs/mon fichier.md" ');
  });

  it("joint le contexte après le texte, avec une clôture qui résiste aux ```", () => {
    expect(withContext("salut", [])).toBe("salut");
    const msg = withContext("explique", [{ title: "Fichier `a.md` :", body: "```js\nx\n```", lang: "md" }]);
    expect(msg).toContain("Contexte joint par Atlas :");
    expect(msg).toContain("````md\n```js\nx\n```\n````");
  });
});

describe("Blocs de code des réponses", () => {
  it("sépare texte et code, avec le langage", () => {
    expect(splitCodeBlocks("Voici :\n```ts\nconst a = 1;\n```\nFin.")).toEqual([
      { kind: "text", text: "Voici :" },
      { kind: "code", lang: "ts", code: "const a = 1;", closed: true },
      { kind: "text", text: "Fin." },
    ]);
  });

  it("garde un bloc non fermé (réponse en cours) et les clôtures imbriquées", () => {
    expect(splitCodeBlocks("````md\n```js\nx\n```\n````")).toEqual([{ kind: "code", lang: "md", code: "```js\nx\n```", closed: true }]);
    expect(splitCodeBlocks("a\n```py\nprint(1)")).toEqual([
      { kind: "text", text: "a" },
      { kind: "code", lang: "py", code: "print(1)", closed: false },
    ]);
    expect(splitCodeBlocks("du `code` en ligne")).toEqual([{ kind: "text", text: "du `code` en ligne" }]);
  });
});

describe("code lens", () => {
  const sym = (name: string, kind: number, start: number, end: number, children?: any[]) => ({
    name,
    kind,
    range: { start: { line: start, character: 0 }, end: { line: end, character: 1 } },
    selectionRange: { start: { line: start, character: 0 }, end: { line: start, character: 1 } },
    children,
  });

  it("garde fonctions, méthodes et classes, pas les fonctions locales ni les variables", () => {
    const tree = [
      sym("Calcul", 5, 0, 9, [sym("ajouter", 6, 1, 3), sym("total", 7, 4, 4)]),
      sym("principale", 12, 11, 20, [sym("aide", 12, 12, 14)]),
      sym("LIMITE", 14, 22, 22),
    ];
    expect(lensTargets(tree).map((t) => `${t.name}:${t.kind}:${t.startLine}`)).toEqual([
      "Calcul:classe:0",
      "ajouter:méthode:1",
      "principale:fonction:11",
    ]);
  });

  it("accepte les SymbolInformation à plat", () => {
    const flat = [
      { name: "f", kind: 12, location: { range: { start: { line: 0, character: 0 }, end: { line: 5, character: 1 } } } },
      { name: "g", kind: 12, location: { range: { start: { line: 1, character: 2 }, end: { line: 2, character: 3 } } } },
      { name: "h", kind: 12, location: { range: { start: { line: 7, character: 0 }, end: { line: 8, character: 1 } } } },
    ];
    expect(lensTargets(flat).map((t) => t.name)).toEqual(["f", "h"]);
  });

  it("rédige les demandes avec le bon article", () => {
    const code = { rel: "src/a.ts", name: "constructor", kind: "constructeur", startLine: 2, endLine: 4, lang: "ts", text: "constructor() {}" };
    expect(explainPrompt(code)).toMatch(/^Explique le constructeur `constructor` :/);
    expect(testsPrompt(code)).toMatch(/^Écris les tests du constructeur `constructor`\./);
    expect(testsPrompt({ ...code, name: "f", kind: "fonction" })).toMatch(/^Écris les tests de la fonction `f`\./);
    expect(explainPrompt(code)).toContain("Dans `src/a.ts` (lignes 2-4) :\n```ts\nconstructor() {}\n```");
  });
});
