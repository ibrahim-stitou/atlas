// Mise en forme des statistiques du projet.

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  const units = ["Ko", "Mo", "Go"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1).replace(".", ",") : Math.round(value)} ${units[unit]}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString("fr-FR").replace(/ | /g, " ");
}

/** Les `max` premières lignes, puis le reste regroupé sous « autres ». */
export function topWithOthers<T extends { files: number; lines: number; bytes: number }>(
  rows: (T & { extension: string })[],
  max: number,
): { extension: string; files: number; lines: number; bytes: number; others?: number }[] {
  if (rows.length <= max) return rows;
  const rest = rows.slice(max - 1);
  return [
    ...rows.slice(0, max - 1),
    {
      extension: "",
      others: rest.length,
      files: rest.reduce((s, r) => s + r.files, 0),
      lines: rest.reduce((s, r) => s + r.lines, 0),
      bytes: rest.reduce((s, r) => s + r.bytes, 0),
    },
  ];
}
