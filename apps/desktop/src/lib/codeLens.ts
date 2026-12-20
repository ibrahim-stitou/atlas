// Code lens Claude : « Expliquer · Écrire les tests » au-dessus des fonctions, méthodes et classes,
// d'après les symboles du serveur de langage.
import { type EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { createEffect, createRoot, on } from "solid-js";
import { type ClaudeAction, actionsFor, claudeActionsState } from "./claudeActions";
import { codeOf, explainPrompt, type LensCode, testsPrompt } from "./claudeLogic";
import { fillClaudePrompt } from "./extensionsLogic";
import { extensionOf } from "./languages";
import { documentSymbols } from "./lsp";
import { relativeTo } from "./paths";
import { settings } from "./settings";
import { lensTargets, type LensTarget } from "./symbols";
import { askClaude } from "./ui";
import { docPath, eachView, editorHooks, isPrimaryView, workspace } from "./workspace";

/** Pause après la dernière frappe avant de redemander les symboles. */
const REFRESH_DELAY = 1200;

/** Symbole suivi par position : début et fin repositionnés à chaque modification. */
interface Lens {
  name: string;
  kind: string;
  from: number;
  to: number;
}

const setLenses = StateEffect.define<Lens[]>();

// Les décorations de bloc doivent venir d'un champ d'état, pas d'un ViewPlugin.
const lensField = StateField.define<{ lenses: Lens[]; deco: DecorationSet }>({
  create: () => ({ lenses: [], deco: Decoration.none }),
  update(value, tr) {
    let lenses = value.lenses;
    for (const e of tr.effects) if (e.is(setLenses)) lenses = e.value;
    if (lenses === value.lenses) {
      if (!tr.docChanged || !lenses.length) return value;
      lenses = lenses.map((l) => ({ ...l, from: tr.changes.mapPos(l.from, -1), to: tr.changes.mapPos(l.to, 1) }));
    }
    return { lenses, deco: decorations(tr.state, lenses) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

function decorations(state: EditorState, lenses: Lens[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let last = -1;
  for (const l of lenses) {
    if (l.from > state.doc.length) continue;
    const line = state.doc.lineAt(l.from);
    if (line.from <= last) continue;
    last = line.from;
    const indent = /^\s*/.exec(line.text)![0].replace(/\t/g, " ".repeat(state.tabSize)).length;
    builder.add(line.from, line.from, Decoration.widget({ widget: new LensWidget(l.name, indent, actionsVersion), block: true, side: -1 }));
  }
  return builder.finish();
}

class LensWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly indent: number,
    /** Actions des extensions au moment du rendu : changées, le lens est redessiné. */
    readonly version: number,
  ) {
    super();
  }

  eq(other: LensWidget) {
    return other.name === this.name && other.indent === this.indent && other.version === this.version;
  }

  toDOM(view: EditorView) {
    const div = document.createElement("div");
    div.className = "cm-lens";
    // Aligné sur le texte de la ligne : marge intérieure des lignes + indentation en caractères de l'éditeur.
    const line = view.contentDOM.querySelector(".cm-line");
    const pad = line ? parseFloat(getComputedStyle(line).paddingLeft) || 0 : 0;
    div.style.paddingLeft = `${pad + this.indent * view.defaultCharacterWidth}px`;
    const action = (label: string, title: string, run: (c: LensCode) => string, send: boolean) => {
      const a = document.createElement("span");
      a.className = "cm-lens-action";
      a.textContent = label;
      a.title = title;
      a.onmousedown = (e) => e.preventDefault();
      a.onclick = () => {
        const code = codeAt(view, view.posAtDOM(div));
        if (code) askClaude(run(code), send);
      };
      return a;
    };
    const found = actionsFor(view.state.facet(docPath) ?? "");
    // Action d'une extension : message préparé dans le champ de saisie, relu avant envoi.
    const fromExtension = (a: ClaudeAction) =>
      action(a.title, `${a.title} (${a.extensionName}) : message préparé dans le panneau Claude`, (c) => fillClaudePrompt(a.prompt, c, found.language, codeOf(c)), false);
    const items = [
      found.explain ? fromExtension(found.explain) : action("Expliquer", `Claude explique ${this.name}`, explainPrompt, true),
      found.tests ? fromExtension(found.tests) : action("Écrire les tests", `Claude écrit les tests de ${this.name}`, testsPrompt, true),
      ...found.extra.map(fromExtension),
    ];
    items.forEach((item, i) => {
      if (i) {
        const sep = document.createElement("span");
        sep.className = "cm-lens-sep";
        sep.textContent = "·";
        div.append(sep);
      }
      div.append(item);
    });
    return div;
  }

  ignoreEvent() {
    return true;
  }
}

/** Code du symbole dont le lens est sur la ligne de `pos`, tel qu'il est maintenant. */
function codeAt(view: EditorView, pos: number): LensCode | null {
  const { state } = view;
  const path = state.facet(docPath);
  const line = state.doc.lineAt(Math.min(pos, state.doc.length));
  const lens = state.field(lensField).lenses.find((l) => l.from >= line.from && l.from <= line.to);
  if (!path || !lens) return null;
  const end = state.doc.lineAt(Math.min(lens.to, state.doc.length));
  return {
    rel: relativeTo(workspace(), path),
    name: lens.name,
    kind: lens.kind,
    startLine: line.number,
    endLine: end.number,
    lang: extensionOf(path),
    text: state.sliceDoc(line.from, end.to),
  };
}

function toLenses(state: EditorState, targets: LensTarget[]): Lens[] {
  const lines = state.doc.lines;
  return targets
    .filter((t) => t.startLine < lines)
    .map((t) => ({
      name: t.name,
      kind: t.kind,
      from: state.doc.line(t.startLine + 1).from,
      to: state.doc.line(Math.min(t.endLine + 1, lines)).to,
    }));
}

const timers = new WeakMap<EditorView, number>();

function schedule(view: EditorView, delay = REFRESH_DELAY) {
  clearTimeout(timers.get(view));
  timers.set(view, window.setTimeout(() => void refresh(view), delay));
}

async function refresh(view: EditorView) {
  if (!settings["editor.codeLens"] || !isPrimaryView(view)) {
    if (view.state.field(lensField, false)?.lenses.length) view.dispatch({ effects: setLenses.of([]) });
    return;
  }
  const doc = view.state.doc;
  const items = await documentSymbols(view);
  // Modifié pendant la requête : un nouveau rafraîchissement est déjà prévu.
  if (!items || view.state.doc !== doc) return;
  view.dispatch({ effects: setLenses.of(toLenses(view.state, lensTargets(items))) });
}

editorHooks.extensions.push(
  lensField,
  ViewPlugin.define((view) => {
    if (view.state.facet(docPath)) schedule(view, 300);
    return {
      update(u) {
        if (u.docChanged) schedule(u.view);
      },
      destroy() {
        clearTimeout(timers.get(view));
      },
    };
  }),
);

let actionsVersion = 0;

// Actions des extensions changées : lens redessinés.
createRoot(() =>
  createEffect(
    on(
      claudeActionsState,
      () => {
        actionsVersion++;
        eachView((v) => schedule(v, 0));
      },
      { defer: true },
    ),
  ),
);

// Réglage changé : lens affichés ou retirés dans tous les éditeurs.
createRoot(() =>
  createEffect(
    on(
      () => settings["editor.codeLens"],
      () => eachView((v) => schedule(v, 0)),
      { defer: true },
    ),
  ),
);
