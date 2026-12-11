import { describe, expect, it } from "vitest";
import { formatBytes, formatCount, topWithOthers } from "./statsLogic";

describe("statistiques du projet", () => {
  it("tailles lisibles", () => {
    expect(formatBytes(512)).toBe("512 o");
    expect(formatBytes(1536)).toBe("1,5 Ko");
    expect(formatBytes(50 * 1024 * 1024)).toBe("50 Mo");
  });
  it("milliers séparés par une espace", () => {
    expect(formatCount(12345)).toBe("12 345");
  });
  it("regroupe le reste sous « autres »", () => {
    const rows = ["ts", "rs", "md", "json"].map((extension, i) => ({ extension, files: 1, lines: 10 - i, bytes: 100 }));
    const top = topWithOthers(rows, 3);
    expect(top.map((r) => r.extension)).toEqual(["ts", "rs", ""]);
    expect(top[2]).toMatchObject({ others: 2, files: 2, lines: 15, bytes: 200 });
    expect(topWithOthers(rows, 4)).toHaveLength(4);
  });
});
