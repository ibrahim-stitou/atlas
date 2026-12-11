/** Mot de prose repéré dans un texte (position relative au début du texte). */
export interface Word {
  from: number;
  to: number;
  word: string;
}

const LETTER = /\p{L}/u;
/** Morceau qui ressemble à du code : chemin, adresse, identifiant, nombre, balise… */
const CODEISH = /[0-9_/\.@#$%=<>{}[\]()|`~^*+:;&]/;
/** camelCase ou PascalCase interne (« getUser », « XMLParser »). */
const CAMEL = /\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}/u;

/**
 * Mots à vérifier dans un commentaire ou une chaîne : on découpe aux espaces, on retire la
 * ponctuation autour, puis on écarte ce qui ressemble à du code, les sigles (tout en
 * majuscules) et les mots de moins de 3 lettres.
 */
export function proseWords(text: string): Word[] {
  const out: Word[] = [];
  const chunk = /\S+/g;
  for (let m = chunk.exec(text); m; m = chunk.exec(text)) {
    let s = m[0];
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || s.includes("://")) continue;
    let start = m.index;
    // Ponctuation de début et de fin (guillemets, parenthèses, virgule, point…).
    const lead = /^[^\p{L}]+/u.exec(s)?.[0].length ?? 0;
    const trail = /[^\p{L}]+$/u.exec(s.slice(lead))?.[0].length ?? 0;
    s = s.slice(lead, s.length - trail);
    start += lead;
    if (s.length < 3 || !LETTER.test(s)) continue;
    if (CODEISH.test(s) || CAMEL.test(s)) continue;
    if (s === s.toUpperCase()) continue;
    out.push({ from: start, to: start + s.length, word: s });
  }
  return out;
}

/** Une chaîne de code n'est vérifiée que si elle ressemble à une phrase (au moins une espace). */
export const looksLikeProse = (text: string) => /\p{L}{2,}\s+\p{L}{2,}/u.test(text);

/** Dictionnaire du projet : un mot par ligne, « # » pour un commentaire. */
export function parseWordList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

/** Mots de cspell.json (`words`), pour reprendre le dictionnaire d'un projet VS Code. */
export function cspellWords(json: string): string[] {
  try {
    const data = JSON.parse(json) as { words?: unknown };
    return Array.isArray(data.words) ? data.words.filter((w): w is string => typeof w === "string") : [];
  } catch {
    return [];
  }
}

/** Ajoute un mot à la liste (fichier texte), en gardant le reste tel quel. */
export function addToWordList(text: string, word: string): string {
  if (parseWordList(text).some((w) => w.toLowerCase() === word.toLowerCase())) return text;
  const base = text && !text.endsWith("\n") ? `${text}\n` : text;
  return `${base}${word}\n`;
}

/** Langues des dictionnaires d'après le réglage. */
export const spellLanguages = (setting: string): string[] => setting.split(",").filter((l) => l === "fr" || l === "en");
