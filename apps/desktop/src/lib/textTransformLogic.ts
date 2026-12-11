// Transformations de texte appliquées à la sélection (ou aux lignes sélectionnées).

export type LineTransform = (lines: string[]) => string[];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const sortLines: LineTransform = (lines) => [...lines].sort((a, b) => collator.compare(a, b));
export const sortLinesDesc: LineTransform = (lines) => sortLines(lines).reverse();
export const uniqueLines: LineTransform = (lines) => [...new Set(lines)];
export const reverseLines: LineTransform = (lines) => [...lines].reverse();

/** Lignes jointes par une espace, sans l'indentation des lignes suivantes. */
export const joinLines: LineTransform = (lines) =>
  lines.length < 2 ? lines : [lines.map((l, i) => (i === 0 ? l.replace(/\s+$/, "") : l.trim())).filter((l, i) => i === 0 || l).join(" ")];

export const upper = (text: string) => text.toLocaleUpperCase();
export const lower = (text: string) => text.toLocaleLowerCase();
/** Casse de titre : première lettre de chaque mot en majuscule. */
export const titleCase = (text: string) => text.toLocaleLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toLocaleUpperCase());
