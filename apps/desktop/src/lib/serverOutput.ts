/**
 * Dernières lignes utiles de la sortie d'erreur d'un serveur arrêté : sans les lignes de pile
 * (`from …` de Ruby, `at …` de Java/Node, `File "…"` de Python), qui cachent le message.
 */
export function lastUsefulLines(stderr: string, count = 6): string {
  const frame = /^\s+(from |at |File ")|^\s*\.\.\. \d+ more/;
  const lines = stderr.split(/\r?\n/).filter((l) => l.trim());
  const useful = lines.filter((l) => !frame.test(l));
  return (useful.length ? useful : lines).slice(-count).join("\n");
}
