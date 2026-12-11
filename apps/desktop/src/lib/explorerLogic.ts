import { norm } from "./paths";

/** Chemins entre `anchor` et `target` (inclus), dans l'ordre affiché. */
export function rangeBetween(order: string[], anchor: string, target: string): string[] {
  const a = order.indexOf(anchor);
  const b = order.indexOf(target);
  if (a < 0 || b < 0) return [target];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Bascule un chemin dans la sélection. */
export function toggled(selection: string[], path: string): string[] {
  return selection.includes(path) ? selection.filter((p) => p !== path) : [...selection, path];
}

const inside = (child: string, parent: string) => norm(child).toLowerCase().startsWith(norm(parent).toLowerCase() + "/");
const same = (a: string, b: string) => norm(a).toLowerCase() === norm(b).toLowerCase();
const parentOf = (p: string) => norm(p).replace(/\/[^/]*$/, "");

/** Éléments à déplacer : sans ceux déjà inclus dans un dossier déplacé ni ceux déjà dans `dir`. */
export function movable(paths: string[], dir: string): string[] {
  const top = paths.filter((p) => !paths.some((q) => q !== p && inside(p, q)));
  return top.filter((p) => !same(parentOf(p), dir));
}

/** Dépôt possible : pas dans un élément déplacé ni dans l'un de ses sous-dossiers. */
export function canDrop(paths: string[], dir: string): boolean {
  return paths.every((p) => !same(p, dir) && !inside(dir, p)) && movable(paths, dir).length > 0;
}

/** Le chemin est-il dans un dossier (ou ce dossier lui-même) ? */
export const isWithin = (path: string, dir: string) => same(path, dir) || inside(path, dir);

/** Filtre : tous les mots de la requête apparaissent dans le chemin relatif. */
export function matchesFilter(rel: string, query: string): boolean {
  const r = rel.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => r.includes(w));
}
