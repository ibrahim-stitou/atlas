export interface TabLike {
  path: string;
  pinned?: boolean;
}

export const pinnedCount = (list: TabLike[]) => list.filter((t) => t.pinned).length;

/** Place d'arrivée permise : un onglet épinglé reste parmi les épinglés (en tête), les autres après eux. */
export function clampMove(list: TabLike[], from: number, to: number): number {
  const n = pinnedCount(list);
  return list[from]?.pinned ? Math.min(Math.max(to, 0), n - 1) : Math.min(Math.max(to, n), list.length - 1);
}

/** Liste avec l'élément `from` déplacé en `to`. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/** Index d'insertion d'après la position du pointeur et les bords des onglets (milieux). */
export function dropIndex(x: number, rects: { left: number; width: number }[], from: number): number {
  let i = rects.findIndex((r) => x < r.left + r.width / 2);
  if (i < 0) i = rects.length;
  return i > from ? i - 1 : i;
}
