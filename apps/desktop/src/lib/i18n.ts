// Traduction de l'interface. Le texte français sert de clé : un texte absent d'un
// dictionnaire reste en français. `t` lit le réglage, donc un appel placé dans le JSX
// (texte ou attribut) suit le changement de langue sans redémarrage.

import { createEffect, createRoot } from "solid-js";
import { en } from "./i18n/en";
import { settings } from "./settings";

export const LANGUAGES = [
  { id: "fr", label: "Français" },
  { id: "en", label: "English" },
] as const;
export type Language = (typeof LANGUAGES)[number]["id"];

const DICTIONARIES: Record<Language, Record<string, string>> = { fr: {}, en };

export const language = (): Language => settings["workbench.language"];

/** Traduit `fr` dans la langue de l'interface ; `{nom}` est remplacé par `vars.nom`. */
export function t(fr: string, vars?: Record<string, string | number>): string {
  const text = DICTIONARIES[language()]?.[fr] ?? fr;
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

/** Comme `t`, mais pour un texte composé dont seule une partie est connue (préfixe « Catégorie : »). */
export function tTitle(fr: string): string {
  const whole = DICTIONARIES[language()]?.[fr];
  if (whole || language() === "fr") return whole ?? fr;
  const i = fr.indexOf(" : ");
  return i > 0 ? `${t(fr.slice(0, i))}: ${t(fr.slice(i + 3))}` : fr;
}

// Langue du document : césure, lecteurs d'écran, correcteur des champs de saisie.
if (typeof document !== "undefined") createRoot(() => createEffect(() => (document.documentElement.lang = language())));
