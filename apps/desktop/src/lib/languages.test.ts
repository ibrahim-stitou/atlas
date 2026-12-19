import { describe, expect, it } from "vitest";
import { languageExtension } from "./languages";

describe("languageExtension", () => {
  it("préfère une double extension connue à la dernière", () => {
    expect(languageExtension("C:\\app\\views\\welcome.blade.php", ["blade.php"])).toBe("blade.php");
    expect(languageExtension("/app/Http/Kernel.php", ["blade.php"])).toBe("php");
    expect(languageExtension("/x/.blade.php", ["blade.php"])).toBe("php");
    expect(languageExtension("/x/Welcome.BLADE.PHP", ["blade.php"])).toBe("blade.php");
  });
});
