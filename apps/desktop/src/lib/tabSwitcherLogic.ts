/** Onglets ouverts dans l'ordre d'utilisation : d'abord ceux de `order` (le plus récent en tête), puis les autres. */
export function mruOrder(order: string[], open: string[]): string[] {
  const openSet = new Set(open);
  const used = order.filter((p) => openSet.has(p));
  const usedSet = new Set(used);
  return [...used, ...open.filter((p) => !usedSet.has(p))];
}

/** `path` en tête de l'ordre d'utilisation. */
export function touch(order: string[], path: string, max = 50): string[] {
  return [path, ...order.filter((p) => p !== path)].slice(0, max);
}

/** Position suivante dans la liste (`step` de 1 ou -1), en boucle. */
export const cycle = (index: number, step: number, length: number) => (index + step + length) % length;
