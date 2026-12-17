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

/**
 * Nom lisible d'une classe jdt:// dans le cache : « spring-boot-3.5.16.jar/org.springframework.boot.SpringApplication.java ».
 * L'URI porte le jar dans son chemin et « <paquet(Classe.class » à la fin de sa requête.
 */
export function classFileName(uri: string): string {
  let d = uri;
  try {
    d = decodeURIComponent(uri);
  } catch {}
  const jar = /([\w.-]+\.jar)\b/.exec(d)?.[1] ?? "classes";
  const m = /<([\w.$]*)\(([\w$]+)\.class/.exec(d) ?? /\/([\w.]+)\/([\w$]+)\.class/.exec(d);
  return m ? `${jar}/${m[1] ? `${m[1]}.` : ""}${m[2]}.java` : `${jar}/${d.replace(/[^\w.-]+/g, "_").slice(-100)}.java`;
}
