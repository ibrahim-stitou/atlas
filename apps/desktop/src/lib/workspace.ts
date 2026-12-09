// État du workspace : dossier ouvert, onglets et documents de l'éditeur.
//
// Une seule EditorView pour toute l'application : chaque onglet garde son propre
// EditorState (texte, historique d'annulation, sélection) et on échange l'état
// affiché au changement d'onglet. Moins de DOM, moins de mémoire.
import { createSignal } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { Compartment, EditorState, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { basicSetup } from "codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { fs } from "./ipc";
import { loadLanguage } from "./languages";

export interface Tab {
  path: string;
  name: string;
  dirty: boolean;
}

export const [workspace, setWorkspace] = createSignal<string | null>(null);
export const [tabs, setTabs] = createStore<Tab[]>([]);
export const [activePath, setActivePath] = createSignal<string | null>(null);
export const [error, setError] = createSignal<string | null>(null);

interface Doc {
  state: EditorState;
  saved: Text;
}

const docs = new Map<string, Doc>();
const language = new Compartment();
let view: EditorView | null = null;

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

function markDirty(path: string, dirty: boolean) {
  const i = tabs.findIndex((t) => t.path === path);
  if (i >= 0 && tabs[i].dirty !== dirty) setTabs(i, "dirty", dirty);
}

function extensions() {
  return [
    basicSetup,
    keymap.of([indentWithTab]),
    oneDark,
    language.of([]),
    EditorView.updateListener.of((u) => {
      const path = activePath();
      if (!u.docChanged || !path) return;
      const doc = docs.get(path);
      if (doc) markDirty(path, !u.state.doc.eq(doc.saved));
    }),
  ];
}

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
  if (doc && view) doc.state = view.state;
}

/** Place le curseur sur `line` (à partir de 1), `column` (à partir de 0) et centre la vue. */
export function goToLine(line: number, column = 0) {
  if (!view || !activePath()) return;
  const doc = view.state.doc;
  const l = doc.line(Math.min(Math.max(1, line), doc.lines));
  const pos = Math.min(l.from + column, l.to);
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  view.focus();
}

/** Donne accès à la vue (commandes CodeMirror lancées depuis la palette). */
export function withView(fn: (v: EditorView) => void) {
  if (view && activePath()) fn(view);
}

export async function openFile(path: string, at?: { line: number; column?: number }) {
  setError(null);
  if (!docs.has(path)) {
    let text: string;
    try {
      text = await fs.readFile(path);
    } catch (e) {
      setError(String(e));
      return;
    }
    const state = EditorState.create({ doc: text, extensions: extensions() });
    docs.set(path, { state, saved: state.doc });
    setTabs(produce((t) => t.push({ path, name: baseName(path), dirty: false })));
    void loadLanguage(path).then((lang) => {
      const doc = docs.get(path);
      if (!lang || !doc) return;
      const effects = language.reconfigure(lang);
      if (activePath() === path && view) view.dispatch({ effects });
      else doc.state = doc.state.update({ effects }).state;
    });
  }
  activate(path);
  if (at) goToLine(at.line, at.column);
}

export function activate(path: string) {
  if (activePath() === path) return;
  stashActive();
  const doc = docs.get(path);
  if (!doc || !view) return;
  setActivePath(path);
  view.setState(doc.state);
  view.focus();
}

export function closeTab(path: string) {
  const i = tabs.findIndex((t) => t.path === path);
  if (i < 0) return;
  docs.delete(path);
  setTabs(produce((t) => t.splice(i, 1)));
  if (activePath() === path) {
    setActivePath(null);
    const next = tabs[Math.min(i, tabs.length - 1)];
    if (next) activate(next.path);
    else view?.setState(EditorState.create({ extensions: extensions() }));
  }
}

export async function saveActive() {
  const path = activePath();
  const doc = path && docs.get(path);
  if (!path || !doc || !view) return;
  const current = view.state.doc;
  try {
    await fs.writeFile(path, current.toString());
    doc.saved = current;
    markDirty(path, !view.state.doc.eq(current));
  } catch (e) {
    setError(String(e));
  }
}

/** Recharge depuis le disque les onglets non modifiés (après une action de Claude par ex.). */
export async function reloadCleanTabs() {
  for (const tab of tabs) {
    const doc = docs.get(tab.path);
    if (!doc || tab.dirty) continue;
    let text: string;
    try {
      text = await fs.readFile(tab.path);
    } catch {
      continue;
    }
    if (text === doc.saved.toString()) continue;
    const isActive = activePath() === tab.path && view;
    const state = isActive ? view!.state : doc.state;
    const tr = state.update({ changes: { from: 0, to: state.doc.length, insert: text } });
    if (isActive) view!.dispatch(tr);
    else doc.state = tr.state;
    doc.saved = tr.state.doc;
    markDirty(tab.path, false);
  }
}
