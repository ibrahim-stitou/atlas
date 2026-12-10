import { describe, expect, it } from "vitest";
import {
  canSuggestAt,
  cleanCommitMessage,
  commitPrompt,
  cleanCompletion,
  cleanEdit,
  completionPrompt,
  editPrompt,
  looksLikeProse,
  nextWord,
  stripFences,
} from "./aiLogic";

describe("stripFences", () => {
  it("retire une clôture Markdown englobante", () => {
    expect(stripFences("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
    expect(stripFences("```\nx\ny\n```\n")).toBe("x\ny");
  });
  it("laisse le texte sans clôture intact", () => {
    expect(stripFences("a ```b``` c")).toBe("a ```b``` c");
  });
});

describe("canSuggestAt", () => {
  it("propose en fin de ligne ou devant des fermants", () => {
    expect(canSuggestAt("  return users.", "")).toBe(true);
    expect(canSuggestAt("foo(", ");")).toBe(true);
    expect(canSuggestAt("  ", "")).toBe(true);
  });
  it("ne propose pas au milieu du code ni en colonne 0 d'une ligne vide", () => {
    expect(canSuggestAt("const ", "x = 1;")).toBe(false);
    expect(canSuggestAt("", "")).toBe(false);
  });
});

describe("completionPrompt", () => {
  it("place le marqueur au curseur et nomme le fichier", () => {
    const doc = "const a = 1;\nconst b = ";
    const p = completionPrompt({ path: "src/a.ts", language: "TypeScript", doc, cursor: doc.length, openFiles: ["b.ts"] });
    expect(p).toContain("File: src/a.ts");
    expect(p).toContain("Other open files: b.ts");
    expect(p).toContain("const b = <CURSOR>");
    expect(p).not.toContain("Start of the file");
  });
  it("ajoute le début du fichier quand la fenêtre est coupée", () => {
    const doc = `import x from "x";\n${"// ligne\n".repeat(1000)}fin`;
    const p = completionPrompt({ path: "a.ts", language: "TypeScript", doc, cursor: doc.length });
    expect(p).toContain("Start of the file:");
    expect(p).toContain('import x from "x";');
    expect(p.length).toBeLessThan(6000);
  });
});

describe("cleanCompletion", () => {
  it("retire ce qui est déjà avant le curseur", () => {
    expect(cleanCompletion("  return users.find((u) => u.ok)", "  return users.", "")).toBe("find((u) => u.ok)");
  });
  it("retire les fermants déjà présents après le curseur", () => {
    expect(cleanCompletion("a, b);", "foo(", ");")).toBe("a, b");
  });
  it("refuse les réponses vides, <NONE> ou en prose", () => {
    expect(cleanCompletion("   ", "x", "")).toBeNull();
    expect(cleanCompletion("<NONE>", "x", "")).toBeNull();
    expect(cleanCompletion("I'm not going to add anything here.", "// ", "")).toBeNull();
  });
  it("limite la longueur", () => {
    const raw = Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n");
    expect(cleanCompletion(raw, "x\n", "")?.split("\n")).toHaveLength(12);
  });
});

describe("looksLikeProse", () => {
  it("distingue une phrase d'un code", () => {
    expect(looksLikeProse("Here is the code")).toBe(true);
    expect(looksLikeProse("If nothing")).toBe(false);
    expect(looksLikeProse("items.map((i) => i.id)")).toBe(false);
  });
});

describe("nextWord", () => {
  it("prend un mot ou une ponctuation, avec les espaces devant", () => {
    expect(nextWord("find((u) => u)")).toBe("find");
    expect(nextWord("((u) => u)")).toBe("((");
    expect(nextWord("  total + 1")).toBe("  total");
  });
});

describe("édition Ctrl+K", () => {
  it("balise la sélection et donne la consigne", () => {
    const doc = "a\nconst x = 1;\nb";
    const p = editPrompt({ path: "f.ts", language: "TypeScript", doc, from: 2, to: 15, instruction: "renomme x en y" });
    expect(p).toContain("Instruction: renomme x en y");
    expect(p).toContain("a\n<SELECTION>const x = 1;\n</SELECTION>b");
  });
  it("aligne la fin de ligne de la réponse sur l'original", () => {
    expect(cleanEdit("```ts\nconst y = 1;\n```", "const x = 1;\n")).toBe("const y = 1;\n");
    expect(cleanEdit("const y = 1;\n\n", "const x = 1;")).toBe("const y = 1;");
    expect(cleanEdit("<SELECTION>z</SELECTION>", "x")).toBe("z");
  });
});

describe("message de commit", () => {
  const ctx = { staged: false, stat: " a.ts | 2 +-", diff: "-x\n+y", untracked: ["b.ts"], recent: ["Ajoute le parseur"] };

  it("joint le style des derniers commits, le résumé, les nouveaux fichiers et le diff", () => {
    const p = commitPrompt(ctx);
    expect(p).toContain("- Ajoute le parseur");
    expect(p).toContain("Changes (everything will be committed):\na.ts | 2 +-");
    expect(p).toContain("New files:\n- b.ts");
    expect(p.endsWith("Diff:\n-x\n+y")).toBe(true);
    expect(commitPrompt({ ...ctx, staged: true, recent: [] })).not.toContain("Recent commit subjects");
  });

  it("tronque les très gros diffs", () => {
    expect(commitPrompt({ ...ctx, diff: "x".repeat(50_000) })).toContain("[diff truncated]");
  });

  it("nettoie la réponse", () => {
    expect(cleanCommitMessage("```\nCorrige le calcul\r\n\r\n\r\n- détail\n```\n")).toBe("Corrige le calcul\n\n- détail");
  });
});
