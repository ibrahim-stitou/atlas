import { describe, expect, it } from "vitest";
import { memoryFiles, projectSlug } from "./claudeMemory";

describe("fichiers de mémoire de Claude", () => {
  it("calcule les chemins Windows", () => {
    const files = memoryFiles("C:\\code\\mon-app", "C:\\Users\\moi");
    const by = Object.fromEntries(files.map((f) => [f.id, f.path]));
    expect(by.project).toBe("C:\\code\\mon-app\\CLAUDE.md");
    expect(by.local).toBe("C:\\code\\mon-app\\CLAUDE.local.md");
    expect(by.user).toBe("C:\\Users\\moi\\.claude\\CLAUDE.md");
    expect(by.auto).toBe("C:\\Users\\moi\\.claude\\projects\\C--code-mon-app\\memory\\MEMORY.md");
    expect(files.find((f) => f.id === "project")?.template).toContain("# mon-app");
  });

  it("calcule les chemins Unix et le nom de dossier de Claude Code", () => {
    const files = memoryFiles("/home/moi/app/", "/home/moi");
    expect(files.find((f) => f.id === "projectDir")?.path).toBe("/home/moi/app/.claude/CLAUDE.md");
    expect(projectSlug("/home/moi/app.v2")).toBe("-home-moi-app-v2");
  });
});
