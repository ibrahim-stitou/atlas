import { describe, expect, it } from "vitest";

describe("commandes /", () => {
  it("ne se déclenche qu'en début de message, avant toute espace", async () => {
    const { slashQuery } = await import("./claudeLogic");
    expect(slashQuery("/")).toEqual({ start: 0, query: "" });
    expect(slashQuery("/comp")).toEqual({ start: 0, query: "comp" });
    expect(slashQuery("/compact garde")).toBeNull();
    expect(slashQuery("texte /comp")).toBeNull();
    expect(slashQuery("/a/b")).toBeNull();
  });
  it("trie par préfixe puis par contenu", async () => {
    const { filterCommands } = await import("./claudeLogic");
    const list = [
      { name: "review", description: "Revue du code" },
      { name: "compact", description: "Compacte la conversation" },
      { name: "context", description: "Remplissage du contexte" },
      { name: "init", description: "Crée CLAUDE.md" },
    ];
    expect(filterCommands(list, "con").map((c) => c.name)).toEqual(["context", "compact"]);
    expect(filterCommands(list, "contexte").map((c) => c.name)).toEqual(["context"]);
    expect(filterCommands(list, "").length).toBe(4);
  });
});
