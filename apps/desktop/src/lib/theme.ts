// Thème clair / sombre / système, appliqué à l'interface (variables CSS) et aux éditeurs.
import { oneDark } from "@codemirror/theme-one-dark";
import type { Extension } from "@codemirror/state";
import { createEffect, createRoot, createSignal } from "solid-js";
import { settings } from "./settings";

const media = window.matchMedia("(prefers-color-scheme: dark)");
const [systemDark, setSystemDark] = createSignal(media.matches);
media.addEventListener("change", (e) => setSystemDark(e.matches));

/** Vrai si le thème effectif est sombre. */
export const isDark = () => {
  const theme = settings["workbench.colorTheme"];
  return theme === "system" ? systemDark() : theme === "dark";
};

/** Thème CodeMirror correspondant (le thème clair est celui par défaut de CodeMirror). */
export const editorTheme = (): Extension => (isDark() ? oneDark : []);

createRoot(() => createEffect(() => (document.documentElement.dataset.theme = isDark() ? "dark" : "light")));
