// Aide intégrée : raccourcis regroupés par catégorie, message de démarrage selon la version.

/** Catégorie d'une commande : ce qui précède « : » dans son titre (« Fichier : … » → « Fichier »). */
export function categoryOf(title: string): string {
  const i = title.indexOf(" : ");
  return i > 0 ? title.slice(0, i) : "Général";
}

export function groupShortcuts<T extends { title: string; keys?: string }>(items: T[], query = ""): [string, T[]][] {
  const q = query.trim().toLowerCase();
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!item.keys) continue;
    if (q && !`${item.title} ${item.keys}`.toLowerCase().includes(q)) continue;
    const cat = categoryOf(item.title);
    groups.set(cat, [...(groups.get(cat) ?? []), item]);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "fr"));
}

/** Au démarrage : première fois, nouvelle version installée, ou rien. */
export function startupMessage(previous: string | null, current: string): "welcome" | "updated" | null {
  if (!previous) return "welcome";
  return previous !== current ? "updated" : null;
}

export const releaseNotesUrl = (version: string) => `https://github.com/ibrahim-stitou/lumen-releases/releases/tag/v${version}`;
