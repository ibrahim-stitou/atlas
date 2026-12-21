import { describe, expect, it } from "vitest";
import { binarySignature, formatSize, hexDump, isBinaryError, isMediaPath } from "./viewerLogic";

describe("visionneuse", () => {
  it("reconnaît les fichiers à ouvrir sans les lire comme du texte", () => {
    for (const p of ["C:\\docs\\Rapport.PDF", "a/photo.jpeg", "b.webp", "son.mp3", "film.mp4", "icone.ico"]) expect(isMediaPath(p)).toBe(true);
    for (const p of ["logo.svg", "main.rs", "README.md", "schema.sql", "pdf", "x.pdf.txt"]) expect(isMediaPath(p)).toBe(false);
  });

  it("repère l'erreur « binaire »", () => {
    expect(isBinaryError("C:\\a\\rapport.pdf: fichier binaire ou non UTF-8")).toBe(true);
    expect(isBinaryError(new Error("accès refusé"))).toBe(false);
  });

  it("écrit les tailles", () => {
    expect(formatSize(512)).toBe("512 o");
    expect(formatSize(1536)).toBe("1,5 Ko");
    expect(formatSize(5 * 1024 * 1024)).toBe("5 Mo");
    expect(formatSize(1536, "en")).toBe("1.5 KB");
  });

  it("produit l'aperçu hexadécimal", () => {
    const rows = hexDump([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x41], 4);
    expect(rows).toEqual([
      { offset: "00000000", hex: "25 50 44 46", ascii: "%PDF" },
      { offset: "00000004", hex: "00 ff 41", ascii: "··A" },
    ]);
  });

  it("reconnaît les signatures courantes", () => {
    expect(binarySignature([0x50, 0x4b, 0x03, 0x04, 0])).toMatch(/ZIP/);
    expect(binarySignature([0x4d, 0x5a, 0x90, 0])).toMatch(/Windows/);
    expect(binarySignature([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20])).toMatch(/SQLite/);
    expect(binarySignature([1, 2, 3, 4])).toBeNull();
    expect(binarySignature(null)).toBeNull();
  });
});
