// Logique pure de la navigation : pile retour/avance, signets, dates relatives (testée à part).
import { norm } from "./paths";

export interface NavLocation {
  path: string;
  line: number;
  column: number;
}

/** Un saut de moins de lignes que cela, dans le même fichier, remplace la position notée. */
export const FAR = 10;

const near = (a: NavLocation, b: NavLocation) => norm(a.path) === norm(b.path) && Math.abs(a.line - b.line) < FAR;

/** Pile retour / avance, comme dans un navigateur. */
export class JumpList {
  readonly back: NavLocation[] = [];
  readonly forward: NavLocation[] = [];
  constructor(private max = 50) {}

  /** Position quittée par un saut : un nouveau chemin efface les positions « en avant ». */
  record(from: NavLocation) {
    const top = this.back[this.back.length - 1];
    if (top && near(top, from)) this.back[this.back.length - 1] = from;
    else this.back.push(from);
    if (this.back.length > this.max) this.back.shift();
    this.forward.length = 0;
  }

  /** Destination d'un retour (-1) ou d'une avance (1) depuis `here`, ou null. */
  travel(dir: -1 | 1, here: NavLocation | null): NavLocation | null {
    const from = dir < 0 ? this.back : this.forward;
    const to = dir < 0 ? this.forward : this.back;
    let target = from.pop();
    // La position actuelle elle-même (après un clic sur la même ligne) : sautée.
    while (target && here && norm(target.path) === norm(here.path) && target.line === here.line) target = from.pop();
    if (!target) return null;
    if (here) to.push(here);
    return target;
  }
}

/** Chemin → lignes (à partir de 1), triées. */
export type BookmarkMap = Record<string, number[]>;

/** Bascule `line` dans la liste triée. */
export function toggled(lines: readonly number[], line: number): number[] {
  return lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line].sort((a, b) => a - b);
}

/** Signet suivant (ou précédent) dans l'ordre fichier puis ligne, en bouclant. */
export function nextBookmark(all: BookmarkMap, from: { path: string; line: number }, dir: 1 | -1) {
  const flat = Object.keys(all)
    .sort()
    .flatMap((path) => all[path].map((line) => ({ path, line })));
  if (!flat.length) return null;
  const cmp = (b: { path: string; line: number }) => (b.path === from.path ? b.line - from.line : b.path < from.path ? -1 : 1);
  if (dir === 1) return flat.find((b) => cmp(b) > 0) ?? flat[0];
  return [...flat].reverse().find((b) => cmp(b) < 0) ?? flat[flat.length - 1];
}

/** « à l'instant », « il y a 5 min », « aujourd'hui à 14:02 », « hier à 09:15 », « 3 déc. à 09:15 ». */
export function relativeTime(time: number, now = Date.now()): string {
  const s = Math.round((now - time) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  const d = new Date(time);
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  if (d.toDateString() === today.toDateString()) return `aujourd'hui à ${hm}`;
  if (d.toDateString() === yesterday.toDateString()) return `hier à ${hm}`;
  const year = d.getFullYear() === today.getFullYear() ? undefined : "numeric";
  return `${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year })} à ${hm}`;
}
