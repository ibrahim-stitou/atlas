// Zoom : toute l'interface (Ctrl+= / Ctrl+- / Ctrl+0, réglage window.zoom) et taille du texte
// de l'éditeur (Ctrl+molette dans l'éditeur, réglage editor.fontSize).
import { EditorView } from "@codemirror/view";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { createEffect, createRoot } from "solid-js";
import { DEFAULTS, setSettings, settings, stepZoom, updateSetting } from "./settings";
import { editorHooks } from "./workspace";

createRoot(() =>
  createEffect(() => {
    const zoom = settings["window.zoom"];
    void getCurrentWebview()
      .setZoom(zoom)
      .catch(() => {});
  }),
);

export const zoomIn = () => void updateSetting("window.zoom", stepZoom(settings["window.zoom"], 1));
export const zoomOut = () => void updateSetting("window.zoom", stepZoom(settings["window.zoom"], -1));
export const zoomReset = () => void updateSetting("window.zoom", DEFAULTS["window.zoom"]);

let fontTimer: ReturnType<typeof setTimeout> | undefined;

/** Taille du texte appliquée tout de suite ; le fichier n'est écrit qu'une fois la molette arrêtée. */
export function changeEditorFont(delta: number) {
  const size = Math.min(Math.max(settings["editor.fontSize"] + delta, 8), 40);
  if (size === settings["editor.fontSize"]) return;
  setSettings("editor.fontSize", size);
  clearTimeout(fontTimer);
  fontTimer = setTimeout(() => void updateSetting("editor.fontSize", settings["editor.fontSize"]), 400);
}

editorHooks.extensions.push(
  EditorView.domEventHandlers({
    wheel(event) {
      if (!event.ctrlKey || event.deltaY === 0) return false;
      event.preventDefault();
      changeEditorFont(event.deltaY < 0 ? 1 : -1);
      return true;
    },
  }),
);
