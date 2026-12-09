// Chemins ↔ URI `file://` du protocole LSP.

const isDrive = (segment: string) => /^[A-Za-z]:$/.test(segment);

export function toUri(path: string): string {
  const segments = path.replace(/\\/g, "/").split("/");
  const joined = segments.map((s, i) => (i === 0 && isDrive(s) ? s.toUpperCase() : encodeURIComponent(s))).join("/");
  return joined.startsWith("/") ? `file://${joined}` : `file:///${joined}`;
}

/** Chemin natif : antislashs et lecteur en majuscule sous Windows. */
export function fromUri(uri: string): string {
  let path = decodeURIComponent(uri.replace(/^file:\/\//, ""));
  if (/^\/[A-Za-z]:/.test(path)) {
    path = path.slice(1);
    path = path[0].toUpperCase() + path.slice(1).replace(/\//g, "\\");
  }
  return path;
}
