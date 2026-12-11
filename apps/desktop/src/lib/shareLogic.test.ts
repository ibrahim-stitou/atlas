import { describe, expect, it } from "vitest";
import { fenceLanguage, shareMarkdown } from "./shareLogic";

describe("copier pour partager", () => {
  it("chemin, lignes et langage", () => {
    expect(shareMarkdown("src/main.py", 3, 5, "def f():\n    return 1\n")).toBe("`src/main.py:3-5`\n\n```python\ndef f():\n    return 1\n```\n");
    expect(shareMarkdown("a.ts", 7, 7, "x")).toContain("`a.ts:7`");
  });
  it("clôture plus longue que celles du texte", () => {
    expect(shareMarkdown("README.md", 1, 3, "```sh\nls\n```")).toBe("`README.md:1-3`\n\n````markdown\n```sh\nls\n```\n````\n");
  });
  it("langage inconnu ou Dockerfile", () => {
    expect(fenceLanguage("notes.xyz")).toBe("");
    expect(fenceLanguage("Dockerfile")).toBe("dockerfile");
    expect(fenceLanguage("Makefile")).toBe("");
  });
});
