// Thèmes de couleur : une palette par thème, appliquée à l'interface (variables CSS),
// à l'éditeur et au terminal. Données seules : le rendu est dans theme.ts.
import { createSignal } from "solid-js";

export interface ColorTheme {
  id: string;
  name: string;
  dark: boolean;
  ui: {
    bg: string;
    bgAlt: string;
    bgHover: string;
    border: string;
    fg: string;
    fgStrong: string;
    accent: string;
    ok: string;
    err: string;
    warn: string;
  };
  editor: { selection: string; activeLine: string; cursor: string };
  syntax: {
    keyword: string;
    string: string;
    number: string;
    comment: string;
    func: string;
    variable: string;
    type: string;
    property: string;
    operator: string;
    constant: string;
    tag: string;
    attribute: string;
    regexp: string;
    heading: string;
    link: string;
    invalid: string;
    meta: string;
  };
}

export const THEMES: ColorTheme[] = [
  {
    id: "dark",
    name: "Atlas sombre",
    dark: true,
    ui: { bg: "#1e2127", bgAlt: "#181a1f", bgHover: "#2c313a", border: "#2f343d", fg: "#abb2bf", fgStrong: "#e6e6e6", accent: "#d97757", ok: "#98c379", err: "#e06c75", warn: "#e5a44a" },
    editor: { selection: "#3e4451", activeLine: "#2c313a80", cursor: "#528bff" },
    syntax: { keyword: "#c678dd", string: "#98c379", number: "#d19a66", comment: "#7f848e", func: "#61afef", variable: "#e06c75", type: "#e5c07b", property: "#e06c75", operator: "#56b6c2", constant: "#d19a66", tag: "#e06c75", attribute: "#d19a66", regexp: "#56b6c2", heading: "#e06c75", link: "#56b6c2", invalid: "#ffffff", meta: "#7f848e" },
  },
  {
    id: "light",
    name: "Atlas clair",
    dark: false,
    ui: { bg: "#ffffff", bgAlt: "#f3f3f3", bgHover: "#e4e6eb", border: "#d9dce1", fg: "#3b3f46", fgStrong: "#16181c", accent: "#c15f3c", ok: "#2e7d32", err: "#c62828", warn: "#b26a00" },
    editor: { selection: "#d7e2f5", activeLine: "#f2f4f8", cursor: "#526fff" },
    syntax: { keyword: "#a626a4", string: "#50a14f", number: "#986801", comment: "#a0a1a7", func: "#4078f2", variable: "#383a42", type: "#c18401", property: "#e45649", operator: "#0184bc", constant: "#986801", tag: "#e45649", attribute: "#986801", regexp: "#0184bc", heading: "#e45649", link: "#4078f2", invalid: "#ca1243", meta: "#a0a1a7" },
  },
  {
    id: "github-dark",
    name: "GitHub sombre",
    dark: true,
    ui: { bg: "#0d1117", bgAlt: "#010409", bgHover: "#161b22", border: "#30363d", fg: "#c9d1d9", fgStrong: "#f0f6fc", accent: "#2f81f7", ok: "#3fb950", err: "#f85149", warn: "#d29922" },
    editor: { selection: "#264f78", activeLine: "#161b2299", cursor: "#58a6ff" },
    syntax: { keyword: "#ff7b72", string: "#a5d6ff", number: "#79c0ff", comment: "#8b949e", func: "#d2a8ff", variable: "#c9d1d9", type: "#ffa657", property: "#79c0ff", operator: "#ff7b72", constant: "#79c0ff", tag: "#7ee787", attribute: "#79c0ff", regexp: "#7ee787", heading: "#79c0ff", link: "#a5d6ff", invalid: "#ffa198", meta: "#8b949e" },
  },
  {
    id: "github-light",
    name: "GitHub clair",
    dark: false,
    ui: { bg: "#ffffff", bgAlt: "#f6f8fa", bgHover: "#eaeef2", border: "#d0d7de", fg: "#24292f", fgStrong: "#1f2328", accent: "#0969da", ok: "#1a7f37", err: "#cf222e", warn: "#9a6700" },
    editor: { selection: "#b6d7ff", activeLine: "#f6f8fa", cursor: "#0969da" },
    syntax: { keyword: "#cf222e", string: "#0a3069", number: "#0550ae", comment: "#6e7781", func: "#8250df", variable: "#24292f", type: "#953800", property: "#0550ae", operator: "#cf222e", constant: "#0550ae", tag: "#116329", attribute: "#0550ae", regexp: "#116329", heading: "#0550ae", link: "#0a3069", invalid: "#82071e", meta: "#6e7781" },
  },
  {
    id: "dracula",
    name: "Dracula",
    dark: true,
    ui: { bg: "#282a36", bgAlt: "#21222c", bgHover: "#343746", border: "#191a21", fg: "#f8f8f2", fgStrong: "#ffffff", accent: "#bd93f9", ok: "#50fa7b", err: "#ff5555", warn: "#ffb86c" },
    editor: { selection: "#44475a", activeLine: "#44475a66", cursor: "#f8f8f0" },
    syntax: { keyword: "#ff79c6", string: "#f1fa8c", number: "#bd93f9", comment: "#6272a4", func: "#50fa7b", variable: "#f8f8f2", type: "#8be9fd", property: "#f8f8f2", operator: "#ff79c6", constant: "#bd93f9", tag: "#ff79c6", attribute: "#50fa7b", regexp: "#ff5555", heading: "#bd93f9", link: "#8be9fd", invalid: "#ff5555", meta: "#6272a4" },
  },
  {
    id: "nord",
    name: "Nord",
    dark: true,
    ui: { bg: "#2e3440", bgAlt: "#272c36", bgHover: "#3b4252", border: "#3b4252", fg: "#d8dee9", fgStrong: "#eceff4", accent: "#88c0d0", ok: "#a3be8c", err: "#bf616a", warn: "#ebcb8b" },
    editor: { selection: "#434c5e", activeLine: "#3b425266", cursor: "#d8dee9" },
    syntax: { keyword: "#81a1c1", string: "#a3be8c", number: "#b48ead", comment: "#616e88", func: "#88c0d0", variable: "#d8dee9", type: "#8fbcbb", property: "#d8dee9", operator: "#81a1c1", constant: "#81a1c1", tag: "#81a1c1", attribute: "#8fbcbb", regexp: "#ebcb8b", heading: "#88c0d0", link: "#88c0d0", invalid: "#bf616a", meta: "#5e81ac" },
  },
  {
    id: "monokai",
    name: "Monokai",
    dark: true,
    ui: { bg: "#272822", bgAlt: "#1e1f1c", bgHover: "#3e3d32", border: "#171814", fg: "#f8f8f2", fgStrong: "#ffffff", accent: "#a6e22e", ok: "#a6e22e", err: "#f92672", warn: "#e6db74" },
    editor: { selection: "#49483e", activeLine: "#3e3d3266", cursor: "#f8f8f0" },
    syntax: { keyword: "#f92672", string: "#e6db74", number: "#ae81ff", comment: "#88846f", func: "#a6e22e", variable: "#f8f8f2", type: "#66d9ef", property: "#f8f8f2", operator: "#f92672", constant: "#ae81ff", tag: "#f92672", attribute: "#a6e22e", regexp: "#e6db74", heading: "#a6e22e", link: "#66d9ef", invalid: "#f92672", meta: "#75715e" },
  },
  {
    id: "solarized-dark",
    name: "Solarized sombre",
    dark: true,
    ui: { bg: "#002b36", bgAlt: "#00212b", bgHover: "#073642", border: "#0a3c48", fg: "#839496", fgStrong: "#eee8d5", accent: "#268bd2", ok: "#859900", err: "#dc322f", warn: "#b58900" },
    editor: { selection: "#274642", activeLine: "#073642", cursor: "#839496" },
    syntax: { keyword: "#859900", string: "#2aa198", number: "#d33682", comment: "#586e75", func: "#268bd2", variable: "#839496", type: "#b58900", property: "#93a1a1", operator: "#859900", constant: "#cb4b16", tag: "#268bd2", attribute: "#93a1a1", regexp: "#dc322f", heading: "#cb4b16", link: "#6c71c4", invalid: "#dc322f", meta: "#6c71c4" },
  },
  {
    id: "solarized-light",
    name: "Solarized clair",
    dark: false,
    ui: { bg: "#fdf6e3", bgAlt: "#eee8d5", bgHover: "#e6dfc8", border: "#ddd6c1", fg: "#657b83", fgStrong: "#073642", accent: "#268bd2", ok: "#859900", err: "#dc322f", warn: "#b58900" },
    editor: { selection: "#e0dbc5", activeLine: "#f5efdc", cursor: "#657b83" },
    syntax: { keyword: "#859900", string: "#2aa198", number: "#d33682", comment: "#93a1a1", func: "#268bd2", variable: "#657b83", type: "#b58900", property: "#586e75", operator: "#859900", constant: "#cb4b16", tag: "#268bd2", attribute: "#586e75", regexp: "#dc322f", heading: "#cb4b16", link: "#6c71c4", invalid: "#dc322f", meta: "#6c71c4" },
  },
  {
    id: "high-contrast",
    name: "Contraste élevé",
    dark: true,
    ui: { bg: "#000000", bgAlt: "#000000", bgHover: "#1f1f1f", border: "#6fc3df", fg: "#ffffff", fgStrong: "#ffffff", accent: "#f38518", ok: "#89d185", err: "#f48771", warn: "#ffd700" },
    editor: { selection: "#0f4a85", activeLine: "#ffffff1a", cursor: "#ffffff" },
    syntax: { keyword: "#569cd6", string: "#ce9178", number: "#b5cea8", comment: "#7ca668", func: "#dcdcaa", variable: "#9cdcfe", type: "#4ec9b0", property: "#9cdcfe", operator: "#ffffff", constant: "#4fc1ff", tag: "#569cd6", attribute: "#9cdcfe", regexp: "#d16969", heading: "#569cd6", link: "#3794ff", invalid: "#f48771", meta: "#c586c0" },
  },
];

/** « system » suit le mode clair / sombre de Windows, avec les thèmes préférés de chaque mode. */
export const SYSTEM_THEME = "system";

// Thèmes apportés par les extensions (identifiants « ext:<extension>/<thème> »), chargés après le
// démarrage. Le dernier appliqué est gardé en cache pour s'afficher dès le lancement suivant.
const CACHE_KEY = "atlas.extensionTheme";
const cached = (): ColorTheme[] => {
  try {
    const t = JSON.parse(globalThis.localStorage?.getItem(CACHE_KEY) ?? "null");
    return t && typeof t.id === "string" && t.ui && t.syntax && t.editor ? [t] : [];
  } catch {
    return [];
  }
};
const [extensionThemes, setExtensionThemesSignal] = createSignal<ColorTheme[]>(cached());

export function setExtensionThemes(themes: ColorTheme[]) {
  setExtensionThemesSignal(themes);
}
/** Garde le thème d'extension appliqué pour le prochain démarrage (aucun si `theme` est intégré). */
export function rememberExtensionTheme(theme: ColorTheme) {
  try {
    if (isExtensionTheme(theme.id)) globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify(theme));
    else globalThis.localStorage?.removeItem(CACHE_KEY);
  } catch {
    /* stockage indisponible */
  }
}

export const isExtensionTheme = (id: string) => id.startsWith("ext:");
/** Thèmes intégrés puis thèmes des extensions activées. */
export const allThemes = (): ColorTheme[] => [...THEMES, ...extensionThemes()];
export const findTheme = (id: string): ColorTheme | undefined => allThemes().find((t) => t.id === id);
export const themeById = (id: string): ColorTheme => findTheme(id) ?? THEMES[0];
/** Un thème d'extension pas encore chargé reste valide : il s'appliquera quand l'extension sera lue. */
export const isThemeId = (id: unknown): id is string =>
  typeof id === "string" && (id === SYSTEM_THEME || isExtensionTheme(id) || THEMES.some((t) => t.id === id));

/** Thème effectif d'un réglage, `system` résolu selon le mode du système. */
export function resolveTheme(id: string, systemDark: boolean, preferredDark: string, preferredLight: string): ColorTheme {
  if (id !== SYSTEM_THEME) return themeById(id);
  const wanted = themeById(systemDark ? preferredDark : preferredLight);
  if (wanted.dark === systemDark) return wanted;
  return themeById(systemDark ? "dark" : "light");
}

// ── Thèmes d'icônes ─────────────────────────────────────────────────────────

export const ICON_THEMES = [
  { id: "colored", name: "Lucide en couleurs", description: "Une icône par type de fichier, colorée selon le langage." },
  { id: "mono", name: "Lucide monochrome", description: "Les mêmes icônes, dans la couleur du texte." },
  { id: "badges", name: "Pastilles", description: "Extension du fichier dans une pastille colorée (TS, PY, {}…)." },
  { id: "none", name: "Aucune", description: "Noms seuls, pour une interface épurée." },
] as const;

/** Thème d'icônes intégré, ou thème d'une extension (`ext:<extension>/<thème>`). */
export type IconThemeId = (typeof ICON_THEMES)[number]["id"] | `ext:${string}`;
