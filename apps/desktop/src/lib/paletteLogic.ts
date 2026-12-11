/** Catégorie d'une commande : ce qui précède « : » dans son titre (« Fichier : enregistrer » → « Fichier »). */
export function categoryOf(title: string): string {
  const m = /^([^:]{1,30}?) ?: /.exec(title);
  return m ? m[1] : "";
}

/** Historique des commandes : la plus récente en tête, sans doublon, `max` au plus. */
export function pushRecent(list: string[], id: string, max = 8): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, max);
}

/** Ordre de la palette sans requête : récentes d'abord, puis par catégorie et titre. */
export function orderCommands<T extends { id: string; title: string }>(all: T[], recent: string[]): { item: T; recent: boolean }[] {
  const byId = new Map(all.map((c) => [c.id, c]));
  const first = recent.map((id) => byId.get(id)).filter((c): c is T => !!c);
  const rest = all
    .filter((c) => !recent.includes(c.id))
    // Les commandes sans catégorie à la fin.
    .sort((a, b) => {
      const ca = categoryOf(a.title);
      const cb = categoryOf(b.title);
      if (!ca !== !cb) return ca ? -1 : 1;
      return ca.localeCompare(cb, "fr") || a.title.localeCompare(b.title, "fr");
    });
  return [...first.map((item) => ({ item, recent: true })), ...rest.map((item) => ({ item, recent: false }))];
}
