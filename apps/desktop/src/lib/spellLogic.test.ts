import { describe, expect, it } from "vitest";
import { addToWordList, cspellWords, looksLikeProse, parseWordList, proseWords, spellLanguages } from "./spellLogic";

const words = (t: string) => proseWords(t).map((w) => w.word);

describe("orthographe", () => {
  it("garde la prose, écarte le code", () => {
    expect(words("// Vérifie l'éditeur, puis (enfin) recommence.")).toEqual(["Vérifie", "l'éditeur", "puis", "enfin", "recommence"]);
    expect(words("voir https://exemple.fr/page et src/lib.rs ou getUserName, foo_bar, HTTP, v2, a.b")).toEqual(["voir"]);
    expect(words("XMLParser maison")).toEqual(["maison"]);
  });

  it("donne les positions des mots", () => {
    const t = "  « bonjour »";
    const [w] = proseWords(t);
    expect(t.slice(w.from, w.to)).toBe("bonjour");
  });

  it("ne vérifie que les chaînes qui ressemblent à une phrase", () => {
    expect(looksLikeProse("Fichier introuvable")).toBe(true);
    expect(looksLikeProse("context-item")).toBe(false);
    expect(looksLikeProse("utf-8")).toBe(false);
  });

  it("lit et complète le dictionnaire du projet", () => {
    expect(parseWordList("# mots\nLumen\n\n tauri \r\n")).toEqual(["Lumen", "tauri"]);
    expect(addToWordList("Lumen", "tauri")).toBe("Lumen\ntauri\n");
    expect(addToWordList("Lumen\n", "lumen")).toBe("Lumen\n");
    expect(addToWordList("", "x")).toBe("x\n");
    expect(cspellWords('{"words":["serde",3,"tokio"]}')).toEqual(["serde", "tokio"]);
    expect(cspellWords("pas du json")).toEqual([]);
  });

  it("lit les langues du réglage", () => {
    expect(spellLanguages("fr,en")).toEqual(["fr", "en"]);
    expect(spellLanguages("en")).toEqual(["en"]);
  });
});
