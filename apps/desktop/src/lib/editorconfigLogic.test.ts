import { describe, expect, it } from "vitest";
import { configDirs, indentationOf, matchesGlob, parseEditorConfig, resolveEditorConfig } from "./editorconfigLogic";

describe(".editorconfig", () => {
  it("motifs de sections", () => {
    expect(matchesGlob("*", "src/a.ts")).toBe(true);
    expect(matchesGlob("*.ts", "src/deep/a.ts")).toBe(true);
    expect(matchesGlob("*.{js,ts}", "b.js")).toBe(true);
    expect(matchesGlob("*.{js,ts}", "b.py")).toBe(false);
    expect(matchesGlob("src/*.ts", "src/a.ts")).toBe(true);
    expect(matchesGlob("src/*.ts", "src/x/a.ts")).toBe(false);
    expect(matchesGlob("src/**.ts", "src/x/a.ts")).toBe(true);
    expect(matchesGlob("/Makefile", "Makefile")).toBe(true);
    expect(matchesGlob("/Makefile", "sub/Makefile")).toBe(false);
    expect(matchesGlob("Makefile", "sub/Makefile")).toBe(true);
    expect(matchesGlob("file{1..3}.txt", "file2.txt")).toBe(true);
    expect(matchesGlob("file{1..3}.txt", "file7.txt")).toBe(false);
    expect(matchesGlob("[!a]*.md", "b.md")).toBe(true);
    expect(matchesGlob("[!a]*.md", "a.md")).toBe(false);
    expect(matchesGlob("a.c?s", "a.css")).toBe(true);
  });

  it("cascade jusqu'à root, section la plus proche prioritaire", () => {
    const top = parseEditorConfig("root = true\n\n[*]\nindent_style = space\nindent_size = 4\ninsert_final_newline = true\n\n[*.md]\ntrim_trailing_whitespace = false\n");
    const sub = parseEditorConfig("# sous-projet\n[*.ts]\nindent_size = 2\nend_of_line = CRLF\n");
    const above = parseEditorConfig("[*]\nindent_style = tab\n");
    const configs = [
      { dir: "C:\\w\\app", file: sub },
      { dir: "C:\\w", file: top },
      { dir: "C:\\", file: above },
    ];
    expect(resolveEditorConfig(configs, "C:\\w\\app\\src\\a.ts")).toEqual({ indent_style: "space", indent_size: 2, end_of_line: "crlf", insert_final_newline: true });
    expect(resolveEditorConfig(configs, "C:\\w\\README.md")).toEqual({ indent_style: "space", indent_size: 4, insert_final_newline: true, trim_trailing_whitespace: false });
    expect(resolveEditorConfig([{ dir: "/w", file: parseEditorConfig("[*]\nindent_size = unset\n") }], "/w/a")).toEqual({});
  });

  it("indentation effective", () => {
    expect(indentationOf({}, 2)).toEqual({ tabSize: 2, unit: "  ", label: "Espaces : 2" });
    expect(indentationOf({ indent_style: "tab", tab_width: 8 }, 2)).toMatchObject({ tabSize: 8, unit: "\t" });
    expect(indentationOf({ indent_style: "space", indent_size: 4 }, 2)).toMatchObject({ tabSize: 4, unit: "    " });
    expect(indentationOf({ indent_size: "tab", tab_width: 3 }, 2)).toMatchObject({ tabSize: 3, unit: "   " });
  });

  it("dossiers à examiner", () => {
    expect(configDirs("C:\\w\\app\\a.ts", "C:\\w")).toEqual(["C:\\w\\app", "C:\\w"]);
    expect(configDirs("/w/a.ts", null)).toEqual(["/w", "/"]);
  });
});
