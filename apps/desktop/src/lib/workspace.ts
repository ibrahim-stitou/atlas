// État du workspace : dossier ouvert, onglets et documents de l'éditeur.
//
// Une seule EditorView pour toute l'application : chaque onglet garde son propre
// EditorState (texte, historique d'annulation, sélection) et on échange l'état
// affiché au changement d'onglet. Moins de DOM, moins de mémoire.
import { clampMove, moved, pinnedCount } from "./tabsLogic";
import { editorVisuals } from "./editorVisuals";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { notifyError } from "./notify";
import { createStore, produce, reconcile } from "solid-js/store";
import { configDirs, indentationOf, parseEditorConfig, resolveEditorConfig, type EditorConfigFile, type EditorConfigProps } from "./editorconfigLogic";
import { message } from "@tauri-apps/plugin-dialog";
import { Annotation, Compartment, EditorSelection, EditorState, type Extension, Facet, type StateEffect, type Text, Transaction, type ChangeSet } from "@codemirror/state";
import { clampPosition, parsePositions, remember } from "./positionsLogic";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightWhitespace,
  keymap,
  lineNumbers,
  rectangularSelection,
  type ViewUpdate,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { lintKeymap } from "@codemirror/lint";
import { activeTheme, editorTheme } from "./theme";
import { baselines, gitGutter } from "./gitGutter";
import { fs } from "./ipc";
import { loadLanguage } from "./languages";
import { baseName, norm } from "./paths";
import { loadSettings, settings, settingsPath } from "./settings";
import { spellChecker } from "./spell";
import { spellLanguages } from "./spellLogic";
import { setSettingsView } from "./ui";
import { detectEol, type Eol, normalizeEol } from "./text";
import { isBinaryError, isMediaPath, type ViewerInfo } from "./viewerLogic";
import { invoke } from "@tauri-apps/api/core";

export type { Eol };

export interface Tab {
  path: string;
  name: string;
  dirty: boolean;
  eol: Eol;
  /** Épinglé : en tête de la barre, épargné par « Fermer les autres » et « Fermer à droite ». */
  pinned?: boolean;
  /** Onglet d'aperçu (simple clic dans l'explorateur), remplacé par l'aperçu suivant ; en italique. */
  preview?: boolean;
  /** Fichier supprimé du disque hors d'Atlas : onglet barré, le contenu reste enregistrable. */
  deleted?: boolean;
  /** Fichier qui n'est pas du texte (image, PDF, média, binaire), montré par la visionneuse. */
  viewer?: ViewerInfo;
}

export const [workspace, setWorkspace] = createSignal<string | null>(null);
export const [tabs, setTabs] = createStore<Tab[]>([]);
export const [activePath, setActivePath] = createSignal<string | null>(null);
/** Erreur à signaler (notification) ; `null` n'a plus d'effet, conservé pour les appels existants. */
export function setError(message: string | null) {
  if (message) notifyError(message);
}
/** Position du curseur dans l'onglet actif (ligne et colonne à partir de 1). */
export const [cursor, setCursor] = createSignal({ line: 1, column: 1, selected: 0 });

interface Doc {
  state: EditorState;
  /** Texte tel qu'enregistré sur le disque (fins de ligne normalisées en `\n`). */
  saved: Text;
  /** Défilement à rétablir quand l'onglet redevient actif. */
  scroll?: StateEffect<unknown>;
}

const docs = new Map<string, Doc>();

// ── Position par fichier (curseur et défilement), retrouvée à la réouverture ─

const POSITIONS_KEY = (root: string) => `atlas.positions:${norm(root).toLowerCase()}`;

function savePosition(path: string, v: EditorView) {
  const root = workspace();
  if (!root) return;
  const { anchor, head } = v.state.selection.main;
  const top = v.lineBlockAtHeight(Math.max(0, v.scrollDOM.scrollTop - v.documentPadding.top)).from;
  const all = remember(parsePositions(localStorage.getItem(POSITIONS_KEY(root))), norm(path), { anchor, head, top });
  localStorage.setItem(POSITIONS_KEY(root), JSON.stringify(all));
}

/** État initial d'un fichier rouvert : curseur et défilement mémorisés, s'il y en a. */
function initialPosition(path: string, length: number): { selection?: EditorSelection; scroll?: StateEffect<unknown> } {
  const root = workspace();
  const saved = root ? parsePositions(localStorage.getItem(POSITIONS_KEY(root)))[norm(path)] : undefined;
  if (!saved) return {};
  const pos = clampPosition(saved, length);
  return { selection: EditorSelection.single(pos.anchor, pos.head), scroll: EditorView.scrollIntoView(pos.top, { y: "start" }) };
}

/** Document neuf pour `path`, avec la position mémorisée. */
function newDoc(path: string, text: string): Doc {
  const doc = normalizeEol(text);
  const { selection, scroll } = initialPosition(path, doc.length);
  const state = EditorState.create({ doc, selection, extensions: extensions(path) });
  return { state, saved: state.doc, scroll };
}

window.addEventListener("beforeunload", () => {
  const path = activePath();
  if (path && view) savePosition(path, view);
});
const language = new Compartment();
const indentation = new Compartment();
const wrapping = new Compartment();
const fontSize = new Compartment();
const theme = new Compartment();
const options = new Compartment();
let view: EditorView | null = null;

/** Volet de droite : seconde vue d'un onglet ouvert, ou aperçu Markdown. */
export interface Secondary {
  kind: "split" | "preview";
  path: string;
}
export const [secondary, setSecondary] = createSignal<Secondary | null>(null);
/** Incrémenté à chaque modification de texte (aperçus, fil d'Ariane). */
export const [editTick, setEditTick] = createSignal(0);
let splitView: EditorView | null = null;
/** Marque les modifications recopiées d'une vue à l'autre, pour ne pas les renvoyer. */
const mirrored = Annotation.define<boolean>();
const splitPath = () => (secondary()?.kind === "split" ? secondary()!.path : null);

/** Chemins récemment fermés, pour « Rouvrir l'onglet fermé ». */
const closedStack: string[] = [];

function markDirty(path: string, dirty: boolean) {
  const i = tabs.findIndex((t) => t.path === path);
  if (i >= 0 && tabs[i].dirty !== dirty) setTabs(i, "dirty", dirty);
  // Une modification garde l'onglet d'aperçu ouvert.
  if (i >= 0 && dirty && tabs[i].preview) setTabs(i, "preview", false);
}

/** L'onglet d'aperçu devient un onglet ordinaire. */
export function keepTab(path: string) {
  const i = tabs.findIndex((t) => t.path === path);
  if (i >= 0 && tabs[i].preview) setTabs(i, "preview", false);
}

/** Déplace un onglet (glisser-déposer) ; les épinglés restent en tête. */
export function moveTab(from: number, to: number) {
  to = clampMove(tabs, from, to);
  if (from === to || from < 0) return;
  setTabs(moved([...tabs], from, to));
  persistSession();
}

/** Épingle ou désépingle : l'onglet rejoint la fin des épinglés ou le début des autres. */
export function togglePin(path: string) {
  const i = tabs.findIndex((t) => t.path === path);
  if (i < 0) return;
  const pin = !tabs[i].pinned;
  setTabs(i, { pinned: pin || undefined, preview: undefined });
  const n = pinnedCount(tabs);
  const to = pin ? n - 1 : n;
  if (to !== i) setTabs(moved([...tabs], i, to));
  persistSession();
}

function tabOf(path: string) {
  return tabs.find((t) => t.path === path);
}

// ── Paramètres → extensions ─────────────────────────────────────────────────

function indentationExt(path?: string | null): Extension {
  const { tabSize, unit } = indentationOf((path && editorConfigs[path]) || {}, settings["editor.tabSize"]);
  return [EditorState.tabSize.of(tabSize), indentUnit.of(unit)];
}

// ── .editorconfig ───────────────────────────────────────────────────────────

/** Propriétés `.editorconfig` de chaque fichier ouvert. */
const [editorConfigs, setEditorConfigs] = createStore<Record<string, EditorConfigProps>>({});
const configCache = new Map<string, Promise<EditorConfigFile | null>>();

function readEditorConfig(dir: string): Promise<EditorConfigFile | null> {
  let file = configCache.get(dir);
  if (!file) {
    const sep = dir.includes("\\") || !dir.includes("/") ? "\\" : "/";
    file = fs.readFile(`${dir.replace(/[\\/]+$/, "")}${sep}.editorconfig`).then(parseEditorConfig, () => null);
    configCache.set(dir, file);
  }
  return file;
}

/** Lit les `.editorconfig` qui s'appliquent au fichier et reconfigure son indentation. */
async function loadEditorConfig(path: string) {
  const dirs = configDirs(path, workspace());
  const files = await Promise.all(dirs.map(readEditorConfig));
  const configs = dirs.flatMap((dir, i) => (files[i] ? [{ dir, file: files[i]! }] : []));
  if (!docs.has(path)) return;
  const props = resolveEditorConfig(configs, path);
  setEditorConfigs(path, reconcile(props));
  // Fin de ligne imposée : appliquée d'office aux fichiers encore sans retour à la ligne.
  const i = tabs.findIndex((t) => t.path === path);
  const eol: Eol | null = props.end_of_line === "crlf" ? "\r\n" : props.end_of_line === "lf" ? "\n" : null;
  if (eol && i >= 0 && tabs[i].eol !== eol && stateOf(path)?.doc.lines === 1) setTabs(i, "eol", eol);
  reconfigureDoc(path, [indentation.reconfigure(indentationExt(path))]);
}

/** Relit les `.editorconfig` (l'un d'eux a changé) et les réapplique aux fichiers ouverts. */
export function reloadEditorConfigs() {
  configCache.clear();
  for (const p of docs.keys()) void loadEditorConfig(p);
}

/** Libellé de l'indentation du fichier pour la barre d'état (« Espaces : 2 », « Tabulations : 4 »). */
export function indentLabel(path: string): string {
  return indentationOf(editorConfigs[path] ?? {}, settings["editor.tabSize"]).label;
}

/** Vrai si un `.editorconfig` règle ce fichier. */
export const hasEditorConfig = (path: string) => Object.keys(editorConfigs[path] ?? {}).length > 0;
const wrappingExt = (): Extension => (settings["editor.wordWrap"] ? EditorView.lineWrapping : []);
const fontSizeExt = (): Extension =>
  EditorView.theme({
    ".cm-scroller": {
      fontSize: `${settings["editor.fontSize"]}px`,
      lineHeight: String(settings["editor.lineHeight"]),
      fontVariantLigatures: settings["editor.fontLigatures"] ? "normal" : "none",
      fontFeatureSettings: settings["editor.fontLigatures"] ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0',
      ...(settings["editor.fontFamily"].trim() ? { fontFamily: `${settings["editor.fontFamily"]}, var(--font-code)` } : {}),
    },
  });

/** Ce que basicSetup fournissait, réglable : chaque option suit un paramètre editor.*. */
function optionsExt(): Extension {
  return [
    settings["editor.lineNumbers"] ? lineNumbers() : [],
    settings["editor.folding"] ? foldGutter() : [],
    settings["editor.highlightActiveLine"] ? [highlightActiveLine(), highlightActiveLineGutter()] : [],
    settings["editor.renderWhitespace"] ? highlightWhitespace() : [],
    editorVisuals({
      guides: settings["editor.guides.indentation"],
      brackets: settings["editor.bracketPairColorization"],
      sticky: settings["editor.stickyScroll"],
      minimap: settings["editor.minimap"],
    }),
    spellChecker(settings["editor.spellCheck"], spellLanguages(settings["editor.spellCheckLanguages"]), (s) => s.facet(docPath)),
    settings["editor.autoClosingBrackets"] ? closeBrackets() : [],
    settings["editor.bracketMatching"] ? bracketMatching() : [],
    drawSelection({ cursorBlinkRate: settings["editor.cursorBlinking"] ? 1200 : 0 }),
    autocompletion({ activateOnTyping: settings["editor.suggestOnType"] }),
  ];
}

/** Partie fixe de la configuration. */
const baseSetup: Extension = [
  highlightSpecialChars(),
  history(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  rectangularSelection(),
  crosshairCursor(),
  highlightSelectionMatches(),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    ...lintKeymap,
  ]),
];

function trackCursor(state: EditorState) {
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  setCursor({ line: line.number, column: sel.head - line.from + 1, selected: Math.abs(sel.to - sel.from) });
}

/** Chemin du fichier porté par chaque état d'éditeur. */
export const docPath = Facet.define<string, string | null>({ combine: (values) => values[0] ?? null });

/** Extensions et rappels fournis par d'autres modules (LSP…), sans import circulaire. */
export const editorHooks = {
  extensions: [] as Extension[],
  closed: [] as ((path: string) => void)[],
  /** Après l'écriture : nouveau texte, et texte enregistré juste avant. */
  saved: [] as ((path: string, text: string, previous: string) => void)[],
  /** Avant l'enregistrement du document affiché (formatage…). */
  beforeSave: [] as ((path: string) => Promise<void>)[],
  /** Juste avant un saut (changement de fichier, aller à la ligne) : position quittée. */
  beforeJump: [] as ((from: { path: string; line: number; column: number }) => void)[],
  /** Faux pour refuser l'enregistrement (fichier verrouillé…). */
  canSave: [] as ((path: string) => boolean)[],
};

/** Position du curseur de l'éditeur principal, ou null sans fichier ouvert. */
export function currentLocation(): { path: string; line: number; column: number } | null {
  const path = activePath();
  if (!view || !path) return null;
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  return { path, line: line.number, column: head - line.from };
}

function noteJump() {
  const from = currentLocation();
  if (from) for (const hook of editorHooks.beforeJump) hook(from);
}

function extensions(path?: string, owner: () => string | null = activePath) {
  return [
    path ? docPath.of(path) : [],
    ...editorHooks.extensions,
    options.of(optionsExt()),
    baseSetup,
    keymap.of([indentWithTab]),
    theme.of(editorTheme()),
    language.of([]),
    indentation.of(indentationExt(path)),
    wrapping.of(wrappingExt()),
    fontSize.of(fontSizeExt()),
    gitGutter(() => {
      const path = owner();
      return path ? baselines.get(norm(path)) : null;
    }),
    EditorView.updateListener.of((u) => {
      const path = owner();
      if (!path) return;
      if (u.view === view && (u.selectionSet || u.docChanged)) trackCursor(u.state);
      if (!u.docChanged) return;
      mirror(u, path);
      setEditTick((n) => n + 1);
      const doc = docs.get(path);
      if (doc) markDirty(path, !u.state.doc.eq(doc.saved));
      scheduleAutoSave(path);
    }),
  ];
}

/** Recopie les modifications d'une vue vers l'autre quand les deux montrent le même fichier. */
function mirror(u: ViewUpdate, path: string) {
  const changes = u.transactions.filter((tr) => tr.docChanged && !tr.annotation(mirrored)).map((tr) => tr.changes);
  if (!changes.length || splitPath() !== path) return;
  if (u.view === splitView) {
    const doc = docs.get(path);
    if (!doc) return;
    for (const c of changes) {
      if (activePath() === path && view) view.dispatch({ changes: c, annotations: [mirrored.of(true), Transaction.addToHistory.of(false)] });
      else doc.state = doc.state.update({ changes: c, annotations: [mirrored.of(true), Transaction.addToHistory.of(false)] }).state;
    }
  } else toSplit(path, changes);
}

function toSplit(path: string, changes: ChangeSet[]) {
  if (!splitView || splitPath() !== path) return;
  for (const c of changes) splitView.dispatch({ changes: c, annotations: [mirrored.of(true), Transaction.addToHistory.of(false)] });
}

/** Met à jour l'état mis de côté d'un onglet non affiché, et le volet scindé s'il le montre. */
function commitStash(path: string, doc: Doc, tr: Transaction) {
  doc.state = tr.state;
  if (tr.docChanged) {
    toSplit(path, [tr.changes]);
    setEditTick((n) => n + 1);
  }
}

/** Applique les paramètres à tous les documents ouverts (et à la vue). */
function reconfigureAll() {
  const effects = [
    wrapping.reconfigure(wrappingExt()),
    fontSize.reconfigure(fontSizeExt()),
    options.reconfigure(optionsExt()),
    theme.reconfigure(editorTheme()),
  ];
  // L'indentation dépend du fichier (.editorconfig).
  for (const path of docs.keys()) reconfigureDoc(path, [...effects, indentation.reconfigure(indentationExt(path))], false);
  if (!activePath() && view) view.dispatch({ effects: [...effects, indentation.reconfigure(indentationExt())] });
  splitView?.dispatch({ effects: [...effects, indentation.reconfigure(indentationExt(splitPath()))] });
}

/** Applique des effets à un document, qu'il soit affiché ou mis de côté, et au volet scindé s'il le montre. */
function reconfigureDoc(path: string, effects: StateEffect<unknown>[], split = true) {
  const doc = docs.get(path);
  if (!doc) return;
  if (path === activePath() && view) view.dispatch({ effects });
  else doc.state = doc.state.update({ effects }).state;
  if (split && splitView && splitPath() === path) splitView.dispatch({ effects });
}

createRoot(() => {
  createEffect(
    on(
      () => [
        settings["editor.tabSize"],
        settings["editor.wordWrap"],
        settings["editor.fontSize"],
        settings["editor.fontFamily"],
        settings["editor.lineHeight"],
        settings["editor.fontLigatures"],
        settings["editor.lineNumbers"],
        settings["editor.folding"],
        settings["editor.highlightActiveLine"],
        settings["editor.renderWhitespace"],
        settings["editor.guides.indentation"],
        settings["editor.bracketPairColorization"],
        settings["editor.stickyScroll"],
        settings["editor.minimap"],
        settings["editor.spellCheck"],
        settings["editor.spellCheckLanguages"],
        settings["editor.autoClosingBrackets"],
        settings["editor.bracketMatching"],
        settings["editor.cursorBlinking"],
        settings["editor.suggestOnType"],
        activeTheme(),
      ],
      reconfigureAll,
      { defer: true },
    ),
  );
});

// ── Vue ─────────────────────────────────────────────────────────────────────

export function mountEditor(parent: HTMLElement) {
  view = new EditorView({ parent, state: EditorState.create({ extensions: extensions() }) });
  return () => {
    view?.destroy();
    view = null;
  };
}

function stashActive() {
  const path = activePath();
  const doc = path && docs.get(path);
  if (doc && view) {
    doc.state = view.state;
    doc.scroll = view.scrollSnapshot();
    savePosition(path, view);
  }
}

function stateOf(path: string): EditorState | null {
  if (path === activePath() && view) return view.state;
  return docs.get(path)?.state ?? null;
}

/** Place le curseur sur `line` (à partir de 1), `column` (à partir de 0) et centre la vue. */
export function goToLine(line: number, column = 0, record = true) {
  if (!view || !activePath()) return;
  if (record) noteJump();
  const doc = view.state.doc;
  const l = doc.line(Math.min(Math.max(1, line), doc.lines));
  const pos = Math.min(l.from + column, l.to);
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  view.focus();
}

/** Donne accès à la vue qui a le focus (commandes CodeMirror lancées depuis la palette). */
export function withView(fn: (v: EditorView) => void) {
  if (splitView?.hasFocus) fn(splitView);
  else if (view && activePath()) fn(view);
}

/** Toutes les vues d'éditeur affichées. */
export function eachView(fn: (v: EditorView) => void) {
  if (view && activePath()) fn(view);
  if (splitView) fn(splitView);
}

export const isPrimaryView = (v: EditorView) => v === view;

/** Éditeur principal, s'il montre un fichier. */
export const primaryView = (): EditorView | null => (view && activePath() ? view : null);

/** Texte courant d'un onglet ouvert. */
export const docText = (path: string) => stateOf(path)?.doc.toString() ?? null;

/** Fichier, curseur et sélections de l'éditeur principal (lignes et colonnes à partir de 1). */
export function editorSnapshot() {
  const path = activePath();
  if (!path || !view) return null;
  const st = view.state;
  const pos = (offset: number) => {
    const line = st.doc.lineAt(offset);
    return { line: line.number, column: offset - line.from + 1 };
  };
  return {
    path,
    cursor: pos(st.selection.main.head),
    selections: st.selection.ranges
      .filter((r) => !r.empty)
      .map((r) => ({ start: pos(r.from), end: pos(r.to), text: st.sliceDoc(r.from, r.to) })),
  };
}

/** Texte d'un fichier : la version ouverte (avec ses modifications non enregistrées) ou celle du disque. */
export async function fileText(path: string): Promise<string> {
  const state = stateOf(path);
  return state ? state.doc.toString() : fs.readFile(path);
}

/** Insère du texte à la place de la sélection de l'éditeur actif ; false sans éditeur. */
export function insertAtCursor(text: string): boolean {
  let done = false;
  withView((v) => {
    v.dispatch(v.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input.paste" });
    v.focus();
    done = true;
  });
  return done;
}

export function focusEditor() {
  view?.focus();
}

// ── Volet de droite ─────────────────────────────────────────────────────────

/** Ouvre l'onglet actif (ou `path`) dans le volet de droite. */
export function openSecondary(kind: Secondary["kind"], path = activePath()) {
  if (!path || !docs.has(path)) return;
  setSecondary({ kind, path });
}

export function closeSecondary() {
  setSecondary(null);
  view?.focus();
}

/** Monte la seconde vue d'un onglet ; renvoyée fonction de nettoyage. */
export function mountSplit(parent: HTMLElement, path: string) {
  const state = stateOf(path);
  if (!state) return () => {};
  splitView = new EditorView({
    parent,
    state: EditorState.create({ doc: state.doc, selection: state.selection, extensions: extensions(path, splitPath) }),
  });
  const mine = splitView;
  void loadLanguage(path).then((lang) => {
    if (splitView === mine) mine.dispatch({ effects: language.reconfigure(lang ?? []) });
  });
  return () => {
    mine.destroy();
    if (splitView === mine) splitView = null;
  };
}

// ── Ouverture, activation ───────────────────────────────────────────────────

function applyLanguage(path: string) {
  void loadLanguage(path).then((lang) => {
    const doc = docs.get(path);
    if (!doc) return;
    const effects = language.reconfigure(lang ?? []);
    if (activePath() === path && view) view.dispatch({ effects });
    else doc.state = doc.state.update({ effects }).state;
  });
}

/** Ouvre settings.json dans l'éditeur (à la place de l'écran Paramètres). */
export async function openSettingsFile() {
  setSettingsView(null);
  try {
    await openFile(await fs.settingsPath());
  } catch (e) {
    setError(String(e));
  }
}

/** Chemin de l'onglet déjà ouvert sur ce fichier (séparateurs ou casse différents), sinon `path`. */
export function tabPathOf(path: string): string {
  if (docs.has(path)) return path;
  const key = norm(path).toLowerCase();
  return tabs.find((t) => norm(t.path).toLowerCase() === key)?.path ?? path;
}

export async function openFile(path: string, at?: { line: number; column?: number }, opts: { preview?: boolean } = {}) {
  setError(null);
  path = tabPathOf(path);
  let replaced: string | null = null;
  if (tabOf(path)?.viewer) {
    if (!opts.preview) keepTab(path);
    activate(path);
    return;
  }
  if (!docs.has(path)) {
    if (isMediaPath(path)) return openViewer(path, opts);
    let text: string;
    try {
      text = await fs.readFile(path);
    } catch (e) {
      if (isBinaryError(e)) return openViewer(path, opts);
      setError(String(e));
      return;
    }
    if (docs.has(path)) return activate(path); // ouvert entre-temps
    docs.set(path, newDoc(path, text));
    const preview = !!opts.preview && settings["workbench.editor.previewTabs"];
    // Un nouvel aperçu prend la place de l'ancien (s'il n'a pas été modifié).
    const old = preview ? tabs.findIndex((t) => t.preview && !t.dirty) : -1;
    const tab: Tab = { path, name: baseName(path), dirty: false, eol: detectEol(text), preview: preview || undefined };
    if (old >= 0) replaced = tabs[old].path;
    setTabs(produce((t) => (old >= 0 ? t.splice(old + 1, 0, tab) : t.push(tab))));
    applyLanguage(path);
    void loadEditorConfig(path);
  } else if (!opts.preview) keepTab(path);
  // Changement de fichier : le saut est déjà noté par activate, pas la position restaurée.
  const switched = activePath() !== path;
  activate(path);
  if (replaced) forceClose(replaced);
  if (at) goToLine(at.line, at.column, !switched);
  persistSession();
}

/** Ouvre `path` dans la visionneuse (image, PDF, audio, vidéo, binaire) : onglet sans texte. */
async function openViewer(path: string, opts: { preview?: boolean }) {
  let info: ViewerInfo;
  try {
    info = await invoke<ViewerInfo>("viewer_open", { path });
  } catch (e) {
    setError(String(e));
    return;
  }
  if (!tabOf(path)) {
    const preview = !!opts.preview && settings["workbench.editor.previewTabs"];
    const old = preview ? tabs.findIndex((t) => t.preview && !t.dirty) : -1;
    const tab: Tab = { path, name: baseName(path), dirty: false, eol: detectEol(""), preview: preview || undefined, viewer: info };
    setTabs(produce((t) => (old >= 0 ? t.splice(old + 1, 0, tab) : t.push(tab))));
    activate(path);
    if (old >= 0) forceClose(tabs[old].path);
  } else activate(path);
  persistSession();
}

/** Onglet actif montré par la visionneuse (pas de texte à modifier). */
export function activeViewer(): ViewerInfo | undefined {
  const path = activePath();
  return path ? tabs.find((t) => t.path === path)?.viewer : undefined;
}

export function activate(path: string) {
  if (activePath() === path) return;
  noteJump();
  if (settings["files.autoSave"] === "onFocusChange") void saveAll();
  stashActive();
  if (tabOf(path)?.viewer) {
    // L'éditeur, caché, ne garde pas le texte précédent : une frappe ne peut plus le modifier.
    setActivePath(path);
    view?.setState(EditorState.create({ extensions: extensions() }));
    persistSession();
    return;
  }
  const doc = docs.get(path);
  if (!doc || !view) return;
  setActivePath(path);
  view.setState(doc.state);
  if (doc.scroll) view.dispatch({ effects: doc.scroll });
  trackCursor(doc.state);
  view.focus();
  persistSession();
}

// ── Fermeture ───────────────────────────────────────────────────────────────

/** Ferme sans rien demander. */
function forceClose(path: string) {
  const i = tabs.findIndex((t) => t.path === path);
  if (i < 0) return;
  if (path === activePath() && view) savePosition(path, view);
  docs.delete(path);
  clearTimeout(autoSaveTimers.get(path));
  autoSaveTimers.delete(path);
  for (const hook of editorHooks.closed) hook(path);
  if (secondary()?.path === path) setSecondary(null);
  closedStack.push(path);
  if (closedStack.length > 30) closedStack.shift();
  setTabs(produce((t) => t.splice(i, 1)));
  if (activePath() === path) {
    setActivePath(null);
    const next = tabs[Math.min(i, tabs.length - 1)];
    if (next) activate(next.path);
    else view?.setState(EditorState.create({ extensions: extensions() }));
  }
  persistSession();
}

/** Demande quoi faire des modifications non enregistrées de `paths`. */
async function confirmDiscard(paths: string[]): Promise<boolean> {
  const dirty = paths.filter((p) => tabOf(p)?.dirty);
  if (dirty.length === 0) return true;
  const names = dirty.map(baseName);
  const what = dirty.length === 1 ? `« ${names[0]} »` : `${dirty.length} fichiers (${names.slice(0, 5).join(", ")}${dirty.length > 5 ? "…" : ""})`;
  const choice = await message(`Enregistrer les modifications de ${what} ?`, {
    title: "Atlas",
    kind: "warning",
    buttons: { yes: "Enregistrer", no: "Ne pas enregistrer", cancel: "Annuler" },
  });
  if (choice === "Enregistrer" || choice === "Yes") {
    for (const p of dirty) if (!(await saveDoc(p))) return false;
    return true;
  }
  return choice === "Ne pas enregistrer" || choice === "No";
}

export async function closeTab(path: string): Promise<boolean> {
  if (!(await confirmDiscard([path]))) return false;
  forceClose(path);
  return true;
}

export async function closeTabs(paths: string[]): Promise<boolean> {
  if (!(await confirmDiscard(paths))) return false;
  for (const p of paths) forceClose(p);
  return true;
}

export const closeAll = () => closeTabs(tabs.map((t) => t.path));
export const closeOthers = (keep: string) => closeTabs(tabs.filter((t) => t.path !== keep && !t.pinned).map((t) => t.path));
export function closeToRight(path: string) {
  const i = tabs.findIndex((t) => t.path === path);
  return closeTabs(tabs.slice(i + 1).filter((t) => !t.pinned).map((t) => t.path));
}

/** Avant de quitter : vrai si on peut fermer la fenêtre. */
export const confirmQuit = () => confirmDiscard(tabs.map((t) => t.path));

export function reopenClosed() {
  while (closedStack.length) {
    const path = closedStack.pop()!;
    if (!docs.has(path)) return void openFile(path);
  }
}

// ── Enregistrement ──────────────────────────────────────────────────────────

/** Nettoyages à l'enregistrement, appliqués au document pour qu'il reste identique au disque. */
function saveEdits(state: EditorState, path: string) {
  const changes: { from: number; to: number; insert?: string }[] = [];
  // `.editorconfig` l'emporte sur les paramètres.
  const config = editorConfigs[path] ?? {};
  if (config.trim_trailing_whitespace ?? settings["files.trimTrailingWhitespace"]) {
    for (let n = 1; n <= state.doc.lines; n++) {
      const line = state.doc.line(n);
      const m = /[ \t]+$/.exec(line.text);
      if (m) changes.push({ from: line.from + m.index, to: line.to });
    }
  }
  if ((config.insert_final_newline ?? settings["files.insertFinalNewline"]) && state.doc.length > 0 && !state.doc.sliceString(state.doc.length - 1).endsWith("\n")) {
    changes.push({ from: state.doc.length, to: state.doc.length, insert: "\n" });
  }
  return changes;
}

/** Enregistre un onglet (actif ou non). Renvoie faux en cas d'échec. */
export async function saveDoc(path: string): Promise<boolean> {
  const doc = docs.get(path);
  const tab = tabOf(path);
  if (!doc || !tab) return false;
  if (editorHooks.canSave.some((hook) => !hook(path))) return false;
  const isActive = activePath() === path && view;
  if ((isActive || splitPath() === path) && settings["editor.formatOnSave"]) {
    // Formatage borné à 2 s : un serveur lent ne bloque pas l'enregistrement.
    const limit = new Promise<void>((resolve) => setTimeout(resolve, 2000));
    for (const hook of editorHooks.beforeSave) await Promise.race([hook(path).catch(() => {}), limit]);
  }
  let state = stateOf(path)!;
  const changes = saveEdits(state, path);
  if (changes.length) {
    const tr = state.update({ changes });
    if (isActive) view!.dispatch(tr);
    else commitStash(path, doc, tr);
    state = tr.state;
  }
  const current = state.doc;
  try {
    await fs.writeFile(path, current.sliceString(0, current.length, tab.eol));
    if (tab.deleted) setTabs((t) => t.path === path, "deleted", false);
    for (const hook of editorHooks.saved) hook(path, current.toString(), doc.saved.toString());
    doc.saved = current;
    markDirty(path, !(stateOf(path)?.doc.eq(current) ?? true));
    if (baseName(path) === ".editorconfig") reloadEditorConfigs();
    if (settingsPath() && norm(path) === norm(settingsPath()!)) {
      const problem = await loadSettings();
      if (problem) setError(problem);
    }
    return true;
  } catch (e) {
    setError(String(e));
    return false;
  }
}

export async function saveActive() {
  const path = splitView?.hasFocus ? splitPath() : activePath();
  if (path) await saveDoc(path);
}

export async function saveAll() {
  for (const t of tabs.filter((t) => t.dirty)) await saveDoc(t.path);
}

const autoSaveTimers = new Map<string, number>();

function scheduleAutoSave(path: string) {
  if (settings["files.autoSave"] !== "afterDelay") return;
  clearTimeout(autoSaveTimers.get(path));
  autoSaveTimers.set(
    path,
    window.setTimeout(() => {
      autoSaveTimers.delete(path);
      if (tabOf(path)?.dirty) void saveDoc(path);
    }, settings["files.autoSaveDelay"]),
  );
}

/** Change la fin de ligne d'un onglet ; prend effet au prochain enregistrement. */
export function setEol(path: string, eol: Eol) {
  const i = tabs.findIndex((t) => t.path === path);
  if (i < 0 || tabs[i].eol === eol) return;
  setTabs(i, "eol", eol);
  setTabs(i, "dirty", true);
}

// ── Synchronisation avec le disque ──────────────────────────────────────────

/** Recharge depuis le disque les onglets non modifiés (après une action de Claude par ex.). */
/** Erreur de lecture due à un fichier absent (Windows : os error 2 ou 3 ; Unix : 2). */
export const isMissingFileError = (e: unknown) => /os error [23]\b|not found|introuvable|cannot find/i.test(String(e));

export async function reloadCleanTabs() {
  for (const tab of [...tabs]) {
    const doc = docs.get(tab.path);
    if (!doc) continue;
    let raw: string;
    try {
      raw = await fs.readFile(tab.path);
    } catch (e) {
      if (isMissingFileError(e) && !tab.deleted) setTabs((t) => t.path === tab.path, "deleted", true);
      continue;
    }
    if (tab.deleted) setTabs((t) => t.path === tab.path, "deleted", false);
    if (tab.dirty) continue;
    const text = normalizeEol(raw);
    if (text === doc.saved.toString()) continue;
    const isActive = activePath() === tab.path && view;
    const state = isActive ? view!.state : doc.state;
    const tr = state.update({ changes: { from: 0, to: state.doc.length, insert: text } });
    if (isActive) view!.dispatch(tr);
    else commitStash(tab.path, doc, tr);
    doc.saved = tr.state.doc;
    markDirty(tab.path, false);
  }
}

const under = (path: string, dir: string) => {
  const p = norm(path);
  const d = norm(dir);
  return p === d || p.startsWith(d + "/");
};

/** Suit un renommage (fichier ou dossier) : les onglets concernés changent de chemin. */
export function renamePaths(from: string, to: string) {
  for (let i = 0; i < tabs.length; i++) {
    const old = tabs[i].path;
    if (!under(old, from)) continue;
    // Les chemins viennent tous du cœur Rust, avec les mêmes séparateurs que `from`.
    const next = to + old.slice(from.length);
    const doc = docs.get(old);
    docs.delete(old);
    if (doc) docs.set(next, doc);
    setTabs(i, { path: next, name: baseName(next) });
    if (tabs[i].viewer) {
      // La visionneuse sert le fichier par son chemin : nouvelle clé pour le nouveau chemin.
      void invoke<ViewerInfo>("viewer_open", { path: next }).then(
        (info) => setTabs((t) => t.path === next, "viewer", info),
        () => {},
      );
    }
    if (activePath() === old) setActivePath(next);
    const side = secondary();
    if (side?.path === old) setSecondary({ ...side, path: next });
    applyLanguage(next);
  }
  persistSession();
}

/** Ferme sans confirmation les onglets d'un fichier ou dossier supprimé. */
export function closeDeleted(path: string) {
  for (const t of tabs.filter((t) => under(t.path, path))) forceClose(t.path);
}

// ── Session ─────────────────────────────────────────────────────────────────

const SESSION_KEY = (root: string) => `atlas.session:${norm(root)}`;
let restoring = false;

function persistSession() {
  const root = workspace();
  if (!root || restoring) return;
  localStorage.setItem(SESSION_KEY(root), JSON.stringify({ tabs: tabs.map((t) => t.path), pinned: tabs.filter((t) => t.pinned).map((t) => t.path), active: activePath() }));
}

/** Rouvre les onglets de la dernière session de ce workspace (les fichiers disparus sont ignorés). */
export async function restoreSession(root: string) {
  let saved: { tabs?: unknown; active?: unknown; pinned?: unknown } = {};
  try {
    saved = JSON.parse(localStorage.getItem(SESSION_KEY(root)) ?? "{}");
  } catch {
    return;
  }
  const paths = Array.isArray(saved.tabs) ? saved.tabs.filter((p): p is string => typeof p === "string") : [];
  restoring = true;
  // Nouveau dossier : les `.editorconfig` ont pu changer depuis la dernière lecture.
  configCache.clear();
  try {
    for (const p of paths) {
      if (tabOf(p)) continue;
      try {
        const pinned = Array.isArray(saved.pinned) && saved.pinned.includes(p) ? true : undefined;
        let text: string | null = null;
        if (!isMediaPath(p)) text = await fs.readFile(p).catch((e) => (isBinaryError(e) ? null : Promise.reject(e)));
        if (text === null) {
          const info = await invoke<ViewerInfo>("viewer_open", { path: p });
          setTabs(produce((t) => t.push({ path: p, name: baseName(p), dirty: false, eol: detectEol(""), pinned, viewer: info })));
          continue;
        }
        if (docs.has(p)) continue;
        docs.set(p, newDoc(p, text));
        setTabs(produce((t) => t.push({ path: p, name: baseName(p), dirty: false, eol: detectEol(text), pinned })));
        applyLanguage(p);
        void loadEditorConfig(p);
      } catch {
        // fichier supprimé ou devenu illisible depuis
      }
    }
  } finally {
    restoring = false;
  }
  const active = typeof saved.active === "string" && tabOf(saved.active) ? saved.active : tabs[0]?.path;
  if (active) activate(active);
}
