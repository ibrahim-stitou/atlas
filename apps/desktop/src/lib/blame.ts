// Blame Git : auteur du dernier changement en fin de ligne courante, et annotation de
// tout le fichier dans une marge (commande « Git : blame du fichier »).
import { createEffect, createRoot, on } from "solid-js";
import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, gutter, GutterMarker, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { fileStates, repo } from "./git";
import { openGitLog } from "./gitLog";
import { age, shortHash, UNCOMMITTED } from "./gitLogic";
import { type Blame, type BlameCommit, git } from "./ipc";
import { norm, relativeTo } from "./paths";
import { settings } from "./settings";
import { docPath, editorHooks, eachView, primaryView, tabs } from "./workspace";

interface BlameState {
  data: Blame | null;
  /** Le texte a changé depuis le calcul : numéros de ligne à recalculer. */
  stale: boolean;
  /** Annotation de tout le fichier dans la marge. */
  gutter: boolean;
}

const setBlame = StateEffect.define<Blame | null>();
const toggleGutter = StateEffect.define<boolean>();
const redrawBlame = StateEffect.define<null>();

const blameField = StateField.define<BlameState>({
  create: () => ({ data: null, stale: false, gutter: false }),
  update(value, tr) {
    let next = tr.docChanged ? { ...value, stale: true } : value;
    for (const e of tr.effects) {
      if (e.is(setBlame)) next = { ...next, data: e.value, stale: false };
      if (e.is(toggleGutter)) next = { ...next, gutter: e.value };
    }
    return next;
  },
});

/** Commit de la ligne `line` (à partir de 1), si le blame est à jour. */
function commitAt(state: EditorState, line: number): BlameCommit | null {
  const b = state.field(blameField, false);
  if (!b?.data || b.stale) return null;
  const i = b.data.lines[line - 1];
  return i === undefined ? null : (b.data.commits[i] ?? null);
}

const describe = (c: BlameCommit) =>
  c.hash === UNCOMMITTED ? "Vous · pas encore validé" : `${c.author}, ${age(c.time)} · ${c.summary}`;

// ── Calcul ──────────────────────────────────────────────────────────────

const wanted = (state: EditorState) => settings["git.inlineBlame"] || !!state.field(blameField, false)?.gutter;

/** Fichier suivi par Git, dans le dépôt ouvert. */
function trackable(path: string | null): { root: string; rel: string } | null {
  const r = repo();
  if (!path || !r) return null;
  const rel = relativeTo(r.root, path);
  if (rel === norm(path)) return null; // hors du dépôt
  const letter = fileStates().get(norm(path));
  if (letter === "U" || letter === "A" || letter === "!") return null;
  return { root: r.root, rel };
}

async function compute(view: EditorView) {
  const path = view.state.facet(docPath);
  const target = trackable(path);
  if (!target || !wanted(view.state)) return;
  const eol = tabs.find((t) => norm(t.path) === norm(path!))?.eol ?? "\n";
  const doc = view.state.doc;
  try {
    const data = await git.blame(target.root, target.rel, doc.sliceString(0, doc.length, eol));
    // Abandonné si le texte a changé pendant le calcul : un nouveau calcul suit.
    if (view.state.doc === doc) view.dispatch({ effects: setBlame.of(data) });
  } catch {
    if (view.state.doc === doc) view.dispatch({ effects: setBlame.of(null) });
  }
}

const fetcher = ViewPlugin.fromClass(
  class {
    timer = 0;
    constructor(readonly view: EditorView) {
      this.schedule(50);
    }
    schedule(delay: number) {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void compute(this.view), delay);
    }
    update(u: ViewUpdate) {
      const turnedOn = u.transactions.some((t) => t.effects.some((e) => e.is(toggleGutter) && e.value));
      if (u.docChanged) this.schedule(800);
      else if (turnedOn || u.startState.facet(docPath) !== u.state.facet(docPath)) this.schedule(0);
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);

/** Recalcule le blame des éditeurs affichés (enregistrement, commit, réglage changé). */
export function refreshBlame() {
  eachView((v) => void compute(v));
}

// ── Blame en ligne ──────────────────────────────────────────────────────

class InlineBlame extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: InlineBlame) {
    return other.text === this.text;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-inline-blame";
    el.textContent = this.text;
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function inlineDeco(state: EditorState): DecorationSet {
  if (!settings["git.inlineBlame"]) return Decoration.none;
  const sel = state.selection.main;
  if (!sel.empty) return Decoration.none;
  const line = state.doc.lineAt(sel.head);
  const c = commitAt(state, line.number);
  if (!c) return Decoration.none;
  return Decoration.set([Decoration.widget({ widget: new InlineBlame(describe(c)), side: 1 }).range(line.to)]);
}

const inline = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = inlineDeco(view.state);
    }
    update(u: ViewUpdate) {
      const changed = u.startState.field(blameField, false) !== u.state.field(blameField, false);
      const redraw = u.transactions.some((t) => t.effects.some((e) => e.is(redrawBlame)));
      if (u.docChanged || u.selectionSet || changed || redraw) this.decorations = inlineDeco(u.state);
    }
  },
  { decorations: (p) => p.decorations },
);

// ── Marge d'annotation ──────────────────────────────────────────────────

class BlameMarker extends GutterMarker {
  constructor(
    readonly commit: BlameCommit,
    readonly first: boolean,
  ) {
    super();
  }
  eq(other: BlameMarker) {
    return other.commit.hash === this.commit.hash && other.first === this.first;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-blame-entry";
    if (!this.first) return el;
    const c = this.commit;
    const uncommitted = c.hash === UNCOMMITTED;
    el.classList.add("first");
    el.textContent = uncommitted ? "pas encore validé" : `${shortHash(c.hash)} ${c.author} · ${age(c.time).replace("il y a ", "")}`;
    el.title = uncommitted ? "Modification pas encore validée" : `${c.hash}\n${c.author} <${c.email}>\n${new Date(c.time * 1000).toLocaleString()}\n\n${c.summary}`;
    return el;
  }
}

const blameGutter = gutter({
  class: "cm-blame-gutter",
  lineMarker(view, block) {
    const state = view.state;
    if (!state.field(blameField).gutter) return null;
    const line = state.doc.lineAt(block.from).number;
    const c = commitAt(state, line);
    if (!c) return null;
    const prev = line > 1 ? commitAt(state, line - 1) : null;
    return new BlameMarker(c, prev?.hash !== c.hash);
  },
  lineMarkerChange: (u) => u.startState.field(blameField) !== u.state.field(blameField),
  initialSpacer: () => new BlameMarker({ hash: "0000000", author: "Auteur exemple", email: "", time: 0, summary: "" }, true),
  domEventHandlers: {
    click(view, block) {
      const c = commitAt(view.state, view.state.doc.lineAt(block.from).number);
      if (c && c.hash !== UNCOMMITTED) openGitLog(null, c.hash);
      return true;
    },
  },
});

const blameGutterShown = EditorView.editorAttributes.compute([blameField], (state) =>
  state.field(blameField).gutter ? { class: "cm-blame-on" } : ({} as Record<string, string>),
);

/** Affiche ou masque l'annotation de blame du fichier actif. */
export function toggleFileBlame() {
  const v = primaryView();
  if (!v) return;
  const on = !v.state.field(blameField).gutter;
  v.dispatch({ effects: toggleGutter.of(on) });
}

const extension: Extension = [blameField, fetcher, inline, blameGutter, blameGutterShown];
editorHooks.extensions.push(extension);
editorHooks.saved.push(() => setTimeout(refreshBlame, 200));

createRoot(() => {
  // Réglage changé : affichage mis à jour, blame calculé s'il manquait.
  createEffect(
    on(
      () => settings["git.inlineBlame"],
      () => {
        eachView((v) => v.dispatch({ effects: redrawBlame.of(null) }));
        refreshBlame();
      },
      { defer: true },
    ),
  );
  // Statut du dépôt rechargé (commit, changement de branche…) : blame recalculé, sans excès.
  let timer = 0;
  createEffect(
    on(
      repo,
      () => {
        clearTimeout(timer);
        timer = window.setTimeout(refreshBlame, 1000);
      },
      { defer: true },
    ),
  );
});
