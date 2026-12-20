// État de la mise en page : panneaux visibles, vue latérale, palette.
import { createSignal } from "solid-js";

export type SidebarView = "explorer" | "search" | "git" | "debug" | "outline" | "refs" | "tests" | "extensions" | "extViews";

export const [sidebarView, setSidebarView] = createSignal<SidebarView>("explorer");
export const [sidebarVisible, setSidebarVisible] = createSignal(true);
export const [claudeVisible, setClaudeVisible] = createSignal(true);
/** Panneau du bas (terminal, problèmes, sortie, console de débogage) visible. */
export const [terminalVisible, setTerminalVisible] = createSignal(false);

export type PanelTab = "terminal" | "problems" | "output" | "debug" | "todo" | "ports" | "extPanel";
/** Onglet du panneau du bas ; Ctrl+J rouvre le dernier affiché. */
export const [panelTab, setPanelTab] = createSignal<PanelTab>("terminal");

export function showPanel(tab: PanelTab) {
  setPanelTab(tab);
  setTerminalVisible(true);
}

/** Demande adressée au panneau Claude : texte pré-rempli, ou envoyé tout de suite. */
export const [askRequest, setAskRequest] = createSignal<{ text: string; send: boolean } | null>(null);

export function askClaude(text: string, send = false) {
  setClaudeVisible(true);
  setAskRequest({ text, send });
}

/** Texte initial de la palette ouverte (`>` commandes, `:` ligne, sinon fichiers), ou null. */
export const [palette, setPalette] = createSignal<string | null>(null);

/** Liste de choix affichée dans la palette (thème…), avec aperçu pendant la navigation. */
export interface PickItem {
  id: string;
  label: string;
  detail?: string;
}
export interface PickRequest {
  placeholder: string;
  items: PickItem[];
  /** Élément sélectionné à l'ouverture. */
  current?: string;
  /** Élément mis en surbrillance (clavier ou souris). */
  onHighlight?: (id: string) => void;
  onAccept: (id: string) => void;
  /** Fermeture sans choix (Échap, clic à côté). */
  onCancel?: () => void;
}
export const [pick, setPick] = createSignal<PickRequest | null>(null);

export function openPick(request: PickRequest) {
  const previous = pick();
  setPick(request);
  // Palette déjà ouverte : la saisie repart de zéro, et la liste remplacée est annulée.
  setPalette(null);
  setPalette("");
  if (previous && previous !== request) previous.onCancel?.();
}

/** Écran Paramètres ouvert (par-dessus l'éditeur), avec la catégorie ou la recherche voulue. */
export const [settingsView, setSettingsView] = createSignal<{ query: string } | null>(null);

/** Demande de focus sur le champ de recherche (incrémenté à chaque Ctrl+Shift+F). */
export const [searchFocus, setSearchFocus] = createSignal(0);


/** Clic dans la barre d'activité : la vue déjà affichée masque la barre latérale. */
export function toggleSidebarView(view: SidebarView) {
  if (sidebarVisible() && sidebarView() === view) setSidebarVisible(false);
  else showSidebar(view);
}

// ── Tailles des panneaux, réglées à la souris et mémorisées ─────────────────

export interface PanelSize {
  key: string;
  initial: number;
  min: number;
  /** Taille maximale selon la fenêtre actuelle. */
  max: () => number;
}

export const SIDEBAR: PanelSize = { key: "atlas.size.sidebar", initial: 240, min: 170, max: () => window.innerWidth * 0.45 };
export const CLAUDE: PanelSize = { key: "atlas.size.claude", initial: 380, min: 280, max: () => window.innerWidth * 0.6 };
export const TERMINAL: PanelSize = { key: "atlas.size.terminal", initial: 260, min: 90, max: () => window.innerHeight * 0.8 };

export function clampSize(panel: PanelSize, value: number): number {
  return Math.round(Math.max(panel.min, Math.min(panel.max(), value)));
}

function storedSize(panel: PanelSize): number {
  // Seul le minimum s'applique ici : au chargement, la fenêtre n'a pas encore sa taille finale.
  const v = Number(localStorage.getItem(panel.key));
  return Number.isFinite(v) && v > 0 ? Math.max(panel.min, Math.round(v)) : panel.initial;
}

export const [sidebarWidth, setSidebarWidth] = createSignal(storedSize(SIDEBAR));
export const [claudeWidth, setClaudeWidth] = createSignal(storedSize(CLAUDE));
export const [terminalHeight, setTerminalHeight] = createSignal(storedSize(TERMINAL));

export function saveSize(panel: PanelSize, value: number) {
  localStorage.setItem(panel.key, String(value));
}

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

/** Capture d'une combinaison de touches (éditeur de raccourcis), ou null. */
export const [keyCapture, setKeyCapture] = createSignal<{ title: string; resolve: (keys: string | null) => void } | null>(null);

/** Attend la combinaison suivante ; null si Échap. */
export function captureKeys(title: string): Promise<string | null> {
  keyCapture()?.resolve(null);
  return new Promise((resolve) => setKeyCapture({ title, resolve }));
}

/** Demande un texte ; null si annulé. */
export function promptText(title: string, value = ""): Promise<string | null> {
  inputRequest()?.resolve(null);
  return new Promise((resolve) => setInputRequest({ title, value, resolve }));
}

// ── Mode zen et plein écran ─────────────────────────────────────────────────

/** Mode zen : l'éditeur seul, en plein écran, sans barres ni panneaux. */
export const [zen, setZen] = createSignal(false);
let beforeZen: { sidebar: boolean; claude: boolean; panel: boolean; fullscreen: boolean } | null = null;

export async function setFullscreen(on: boolean) {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setFullscreen(on);
}

export async function toggleFullscreen() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  await win.setFullscreen(!(await win.isFullscreen()));
}

export async function toggleZen() {
  if (!zen()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    beforeZen = { sidebar: sidebarVisible(), claude: claudeVisible(), panel: terminalVisible(), fullscreen: await getCurrentWindow().isFullscreen() };
    setSidebarVisible(false);
    setClaudeVisible(false);
    setTerminalVisible(false);
    setZen(true);
    if (!beforeZen.fullscreen) await setFullscreen(true).catch(() => {});
  } else {
    setZen(false);
    const prev = beforeZen;
    beforeZen = null;
    if (!prev) return;
    setSidebarVisible(prev.sidebar);
    setClaudeVisible(prev.claude);
    setTerminalVisible(prev.panel);
    if (!prev.fullscreen) await setFullscreen(false).catch(() => {});
  }
}
