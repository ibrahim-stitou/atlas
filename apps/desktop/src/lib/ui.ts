// État de la mise en page : panneaux visibles, vue latérale, palette.
import { createSignal } from "solid-js";

export type SidebarView = "explorer" | "search" | "git" | "debug" | "refs";

export const [sidebarView, setSidebarView] = createSignal<SidebarView>("explorer");
export const [sidebarVisible, setSidebarVisible] = createSignal(true);
export const [claudeVisible, setClaudeVisible] = createSignal(true);
export const [terminalVisible, setTerminalVisible] = createSignal(false);

/** Demande adressée au panneau Claude : texte pré-rempli, ou envoyé tout de suite. */
export const [askRequest, setAskRequest] = createSignal<{ text: string; send: boolean } | null>(null);

export function askClaude(text: string, send = false) {
  setClaudeVisible(true);
  setAskRequest({ text, send });
}

/** Texte initial de la palette ouverte (`>` commandes, `:` ligne, sinon fichiers), ou null. */
export const [palette, setPalette] = createSignal<string | null>(null);

/** Demande de focus sur le champ de recherche (incrémenté à chaque Ctrl+Shift+F). */
export const [searchFocus, setSearchFocus] = createSignal(0);

/** Demande d'ouverture d'un nouveau terminal (incrémenté). */
export const [newTerminal, setNewTerminal] = createSignal(0);

export function showSidebar(view: SidebarView) {
  if (sidebarVisible() && sidebarView() === view && view === "explorer") {
    setSidebarVisible(false);
    return;
  }
  setSidebarView(view);
  setSidebarVisible(true);
  if (view === "search") setSearchFocus((n) => n + 1);
}

/** Saisie demandée à l'utilisateur (boîte en haut de la fenêtre), ou null. */
export const [inputRequest, setInputRequest] = createSignal<{
  title: string;
  value: string;
  resolve: (value: string | null) => void;
} | null>(null);

/** Demande un texte ; null si annulé. */
export function promptText(title: string, value = ""): Promise<string | null> {
  inputRequest()?.resolve(null);
  return new Promise((resolve) => setInputRequest({ title, value, resolve }));
}
