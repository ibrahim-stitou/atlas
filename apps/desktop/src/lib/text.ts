// Fins de ligne : l'éditeur travaille en `\n`, le disque garde la convention du fichier.

export type Eol = "\n" | "\r\n";

/** Fin de ligne dominante ; un fichier sans saut de ligne suit la plateforme. */
export function detectEol(text: string, platformDefault: Eol = defaultEol()): Eol {
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  if (crlf === 0 && lf === 0) return platformDefault;
  return crlf > lf ? "\r\n" : "\n";
}

export const normalizeEol = (text: string) => text.replace(/\r\n?/g, "\n");

export function defaultEol(): Eol {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("Windows") ? "\r\n" : "\n";
}
