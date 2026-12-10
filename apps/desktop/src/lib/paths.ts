/** Chemins comparables quel que soit le séparateur (Windows renvoie des `\`). */
export const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

export const parentOf = (p: string) => {
  const n = norm(p);
  return n.slice(0, Math.max(0, n.lastIndexOf("/")));
};

export const baseName = (p: string) => norm(p).split("/").pop() ?? p;

/** Chemin relatif au dossier `root` (séparateurs `/`), ou le chemin entier s'il est ailleurs. */
export function relativeTo(root: string | null, path: string): string {
  const p = norm(path);
  if (!root) return p;
  const r = norm(root);
  return p.toLowerCase().startsWith(r.toLowerCase() + "/") ? p.slice(r.length + 1) : p;
}

/** Chemin relatif `rel` (lien Markdown…) résolu depuis le fichier `from`, avec les séparateurs de `from`. */
export function resolveRelative(from: string, rel: string): string {
  const parts = parentOf(from).split("/");
  for (const seg of rel.replace(/\\/g, "/").split("/")) {
    if (seg === "..") {
      if (parts.length > 1) parts.pop();
    } else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join(from.includes("\\") ? "\\" : "/");
}

/** `p` tel quel s'il est absolu, sinon résolu depuis le dossier `dir`. */
export function absoluteFrom(dir: string, p: string): string {
  if (/^([A-Za-z]:)?[\\/]/.test(p)) return p;
  return resolveRelative(`${dir}${dir.includes("\\") ? "\\" : "/"}_`, p);
}
