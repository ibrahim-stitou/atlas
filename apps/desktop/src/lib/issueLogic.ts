/** Dépôt public où les utilisateurs signalent les problèmes. */
export const ISSUES_URL = "https://github.com/ibrahim-stitou/atlas-releases/issues/new";

/**
 * Lien vers un nouveau ticket prérempli : seules la version et la plateforme y figurent.
 * Rien n'est envoyé : la page s'ouvre dans le navigateur et l'utilisateur relit avant de publier.
 */
export function issueUrl(about: string): string {
  const body = [
    "### Ce qui se passe",
    "",
    "",
    "### Ce qui était attendu",
    "",
    "",
    "### Étapes pour reproduire",
    "",
    "1. ",
    "",
    "### Environnement",
    "",
    about,
  ].join("\n");
  return `${ISSUES_URL}?${new URLSearchParams({ body }).toString()}`;
}
