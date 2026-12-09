// Correspondance floue façon « ouverture rapide » : les caractères de la requête doivent
// apparaître dans l'ordre ; les débuts de mots, les suites contiguës et le nom de fichier comptent plus.

export interface FuzzyMatch {
  score: number;
  /** Indices des caractères retenus dans la cible, pour le surlignage. */
  positions: number[];
}

const isBoundary = (target: string, i: number) => {
  if (i === 0) return true;
  const prev = target[i - 1];
  if ("/\\_-. ".includes(prev)) return true;
  // camelCase : minuscule suivie d'une majuscule.
  return prev === prev.toLowerCase() && target[i] !== target[i].toLowerCase();
};

export function fuzzy(query: string, target: string): FuzzyMatch | null {
  const q = query.replace(/\s+/g, "").toLowerCase();
  if (!q) return { score: 0, positions: [] };
  const t = target.toLowerCase();
  // Recherche depuis la fin pour privilégier le nom de fichier, puis repli depuis le début.
  const fromEnd = matchFrom(q, t, target, t.lastIndexOf("/") + 1);
  const fromStart = matchFrom(q, t, target, 0);
  if (!fromEnd) return fromStart;
  if (!fromStart) return fromEnd;
  return fromEnd.score >= fromStart.score ? fromEnd : fromStart;
}

function matchFrom(q: string, t: string, original: string, start: number): FuzzyMatch | null {
  const positions: number[] = [];
  let score = 0;
  let ti = start;
  let prev = -2;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    score += 1;
    if (found === prev + 1) score += 4;
    if (isBoundary(original, found)) score += 3;
    positions.push(found);
    prev = found;
    ti = found + 1;
  }
  // Correspondances dans le nom de fichier et cibles courtes en tête.
  const nameStart = t.lastIndexOf("/") + 1;
  if (positions[0] >= nameStart) score += 6;
  score -= t.length * 0.02;
  return { score, positions };
}

/** Trie `items` selon la requête et garde les `limit` meilleurs. */
export function rank<T>(items: readonly T[], query: string, key: (item: T) => string, limit = 60) {
  const out: { item: T; match: FuzzyMatch }[] = [];
  for (const item of items) {
    const match = fuzzy(query, key(item));
    if (match) out.push({ item, match });
  }
  if (query.trim()) out.sort((a, b) => b.match.score - a.match.score);
  return out.slice(0, limit);
}
