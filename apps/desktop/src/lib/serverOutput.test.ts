import { describe, expect, it } from "vitest";
import { lastUsefulLines } from "./serverOutput";

describe("lastUsefulLines", () => {
  it("écarte les lignes de pile pour garder le message", () => {
    const ruby = "Installing prism 1.9.0 with native extensions\nGem::Ext::BuildError: ERROR: Failed to build gem native extension.\n\tfrom C:/ruby/bundler/cli.rb:29:in 'start'\n\tfrom C:/ruby/bin/bundle:33:in '<main>'\n";
    expect(lastUsefulLines(ruby, 2)).toBe("Installing prism 1.9.0 with native extensions\nGem::Ext::BuildError: ERROR: Failed to build gem native extension.");
    const node = "Error: Cannot find module 'x'\n    at Module._resolveFilename (node:internal)\n    at main.js:1:1";
    expect(lastUsefulLines(node)).toBe("Error: Cannot find module 'x'");
  });

  it("garde les lignes telles quelles s'il n'y a que de la pile ou rien", () => {
    expect(lastUsefulLines("\tfrom a\n\tfrom b")).toBe("\tfrom a\n\tfrom b");
    expect(lastUsefulLines("\n  \n")).toBe("");
  });
});
