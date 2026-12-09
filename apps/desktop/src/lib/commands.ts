// Toutes les actions de l'IDE : la palette (Ctrl+Shift+P) et les raccourcis lisent cette liste.
import { openSearchPanel } from "@codemirror/search";
import { pickFolder } from "./project";
import {
  claudeVisible,
  setClaudeVisible,
  setNewTerminal,
  setPalette,
  setSidebarVisible,
  setTerminalVisible,
  showSidebar,
  sidebarVisible,
  terminalVisible,
} from "./ui";
import { activePath, closeTab, saveActive, withView } from "./workspace";

export interface Command {
  id: string;
  title: string;
  /** Raccourci affiché ; la détection se fait dans `matches`. */
  keys?: string;
  matches?: (e: KeyboardEvent) => boolean;
  run: () => void;
}

const ctrl = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.altKey;
const key = (e: KeyboardEvent, k: string, shift = false) => ctrl(e) && e.shiftKey === shift && e.key.toLowerCase() === k;

export const commands: Command[] = [
  { id: "file.open", title: "Fichier : ouvrir un dossier…", keys: "Ctrl+O", matches: (e) => key(e, "o"), run: () => void pickFolder() },
  { id: "file.quickOpen", title: "Fichier : ouverture rapide", keys: "Ctrl+P", matches: (e) => key(e, "p"), run: () => setPalette("") },
  { id: "file.save", title: "Fichier : enregistrer", keys: "Ctrl+S", matches: (e) => key(e, "s"), run: () => void saveActive() },
  {
    id: "file.close",
    title: "Fichier : fermer l'onglet",
    keys: "Ctrl+W",
    matches: (e) => key(e, "w"),
    run: () => {
      const p = activePath();
      if (p) closeTab(p);
    },
  },
  { id: "palette", title: "Afficher toutes les commandes", keys: "Ctrl+Shift+P", matches: (e) => key(e, "p", true), run: () => setPalette(">") },
  { id: "editor.goToLine", title: "Éditeur : aller à la ligne…", keys: "Ctrl+G", matches: (e) => key(e, "g"), run: () => setPalette(":") },
  { id: "editor.find", title: "Éditeur : rechercher / remplacer dans le fichier", keys: "Ctrl+F", run: () => withView(openSearchPanel) },
  { id: "view.explorer", title: "Affichage : explorateur", keys: "Ctrl+Shift+E", matches: (e) => key(e, "e", true), run: () => showSidebar("explorer") },
  { id: "view.search", title: "Affichage : rechercher dans les fichiers", keys: "Ctrl+Shift+F", matches: (e) => key(e, "f", true), run: () => showSidebar("search") },
  { id: "view.sidebar", title: "Affichage : afficher/masquer la barre latérale", keys: "Ctrl+B", matches: (e) => key(e, "b"), run: () => setSidebarVisible(!sidebarVisible()) },
  {
    id: "view.terminal",
    title: "Affichage : afficher/masquer le terminal",
    keys: "Ctrl+J",
    // Ctrl+J partout ; Ctrl+` (touche ² en AZERTY) comme dans les autres éditeurs.
    matches: (e) => key(e, "j") || (ctrl(e) && !e.shiftKey && e.code === "Backquote"),
    run: () => setTerminalVisible(!terminalVisible()),
  },
  {
    id: "terminal.new",
    title: "Terminal : nouveau terminal",
    keys: "Ctrl+Shift+`",
    matches: (e) => ctrl(e) && e.shiftKey && e.code === "Backquote",
    run: () => {
      setTerminalVisible(true);
      setNewTerminal((n) => n + 1);
    },
  },
  { id: "view.claude", title: "Affichage : afficher/masquer Claude", keys: "Ctrl+Shift+A", matches: (e) => key(e, "a", true), run: () => setClaudeVisible(!claudeVisible()) },
];

/** Raccourcis globaux, en phase de capture pour passer avant l'éditeur et le terminal. */
export function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const cmd = commands.find((c) => c.matches?.(e));
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    cmd.run();
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
