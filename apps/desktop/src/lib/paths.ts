/** Chemins comparables quel que soit le séparateur (Windows renvoie des `\`). */
export const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

export const parentOf = (p: string) => {
  const n = norm(p);
  return n.slice(0, Math.max(0, n.lastIndexOf("/")));
};

export const baseName = (p: string) => norm(p).split("/").pop() ?? p;
