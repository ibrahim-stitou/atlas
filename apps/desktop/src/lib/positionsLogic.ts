// Position (curseur et défilement) mémorisée par fichier, pour la retrouver à la réouverture.

export interface FilePosition {
  anchor: number;
  head: number;
  /** Début de la première ligne visible. */
  top: number;
}

export type Positions = Record<string, FilePosition>;

export const MAX_POSITIONS = 300;

const isPosition = (v: unknown): v is FilePosition =>
  !!v && typeof v === "object" && ["anchor", "head", "top"].every((k) => Number.isInteger((v as Record<string, unknown>)[k]) && (v as Record<string, number>)[k] >= 0);

export function parsePositions(raw: string | null): Positions {
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, v]) => isPosition(v))) as Positions;
  } catch {
    return {};
  }
}

/** Mémorise `pos` pour `path` (le plus récent en dernier) ; les plus anciens au-delà de `max` sont oubliés. */
export function remember(positions: Positions, path: string, pos: FilePosition, max = MAX_POSITIONS): Positions {
  const entries = Object.entries(positions).filter(([p]) => p !== path);
  entries.push([path, pos]);
  return Object.fromEntries(entries.slice(-max));
}

/** Position ramenée dans un document de `length` caractères (le fichier a pu raccourcir). */
export const clampPosition = (pos: FilePosition, length: number): FilePosition => ({
  anchor: Math.min(pos.anchor, length),
  head: Math.min(pos.head, length),
  top: Math.min(pos.top, length),
});
