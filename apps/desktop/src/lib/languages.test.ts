import { describe, expect, it } from "vitest";
import { languageByName, languageExtension, languageName, loadLanguage, setExtensionLanguages } from "./languages";

describe("languageExtension", () => {
  it("préfère une double extension connue à la dernière", () => {
    expect(languageExtension("C:\\app\\views\\welcome.blade.php", ["blade.php"])).toBe("blade.php");
    expect(languageExtension("/app/Http/Kernel.php", ["blade.php"])).toBe("php");
    expect(languageExtension("/x/.blade.php", ["blade.php"])).toBe("php");
    expect(languageExtension("/x/Welcome.BLADE.PHP", ["blade.php"])).toBe("blade.php");
  });
});

describe("langages reconnus", () => {
  it("nomme les langages de toutes les piles courantes", () => {
    const cases: Record<string, string> = {
      "schema.sql": "SQL", "dump.pgsql": "SQL (PostgreSQL)", "proc.plsql": "SQL (PL/SQL)",
      "main.go": "Go", "main.c": "C", "lib.hpp": "C++", "Program.cs": "C#", "app.rb": "Ruby",
      "deploy.sh": "Shell", "build.ps1": "PowerShell", "Cargo.toml": "TOML", "init.lua": "Lua",
      "main.dart": "Dart", "App.swift": "Swift", "analyse.R": "R", "Main.hs": "Haskell",
      "mix.exs": "Elixir", "core.clj": "Clojure", "api.proto": "Protocol Buffers", "fix.patch": "Diff",
      "page.mdx": "MDX", "App.csproj": "XML", "base.twig": "Jinja",
    };
    for (const [file, name] of Object.entries(cases)) expect(languageName(file), file).toBe(name);
    expect(languageName("notes.xyz")).toBe("Texte brut");
  });

  it("reconnaît les fichiers à leur nom", () => {
    expect(languageName("/app/Dockerfile")).toBe("Dockerfile");
    expect(languageName("/app/Dockerfile.prod")).toBe("Dockerfile");
    expect(languageName("C:\\app\\Makefile")).toBe("Makefile");
    expect(languageName("CMakeLists.txt")).toBe("CMake");
    expect(languageName("Gemfile")).toBe("Ruby");
    expect(languageName("Jenkinsfile")).toBe("Groovy");
    expect(languageName(".env.local")).toBe("INI");
    expect(languageName(".gitignore")).toBe("Ignore");
    expect(languageByName("README.md")).toBeNull();
  });

  it("charge la coloration sans erreur", async () => {
    for (const file of ["a.sql", "a.go", "a.cpp", "a.cs", "a.rb", "a.sh", "Dockerfile", "a.toml"]) expect(await loadLanguage(file), file).toBeTruthy();
  });

  it("laisse passer la grammaire d'une extension avant la coloration de repli", () => {
    setExtensionLanguages([{ extensions: ["cs"], name: "C# (extension)" }]);
    expect(languageName("Program.cs")).toBe("C# (extension)");
    setExtensionLanguages([]);
    expect(languageName("Program.cs")).toBe("C#");
  });
});
