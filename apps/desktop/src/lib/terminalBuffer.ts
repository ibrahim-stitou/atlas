// Texte des terminaux ouverts, lu pour la mention @terminal du panneau Claude.

const readers = new Map<number, (maxLines: number) => string>();
let current: number | null = null;

/** Enregistre la lecture d'un terminal ; renvoie la fonction qui la retire. */
export function registerTerminal(key: number, read: (maxLines: number) => string) {
  readers.set(key, read);
  return () => void readers.delete(key);
}

export function setCurrentTerminal(key: number | null) {
  current = key;
}

/** Dernières lignes du terminal actif, ou null s'il n'y en a pas. */
export function terminalText(maxLines = 150): string | null {
  const read = current === null ? undefined : readers.get(current);
  return read ? read(maxLines) : null;
}
