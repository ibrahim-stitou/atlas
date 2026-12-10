// Ctrl+K : Claude réécrit la sélection selon une consigne ; le résultat s'affiche en diff
// dans l'éditeur, à accepter ou refuser bloc par bloc (ou tout d'un coup).
import { getChunks, getOriginalDoc, unifiedMergeView } from "@codemirror/merge";
import { Compartment, type EditorState, Prec, StateEffect, StateField, type Extension, type Text } from "@codemirror/state";
import { Decoration, EditorView, keymap, type Panel, showPanel } from "@codemirror/view";
import { cleanEdit, editPrompt } from "./aiLogic";
import { AssistPool } from "./assist";
import { languageName } from "./languages";
import { notifyError, notifyInfo, notifyWarning } from "./notify";
import { parentOf, relativeTo } from "./paths";
import { settings } from "./settings";
import { promptText } from "./ui";
import { docPath, editorHooks, workspace } from "./workspace";

type Phase =
  | { kind: "pending"; from: number; to: number; label: string; received: number }
  | { kind: "review"; label: string };

const setPhase = StateEffect.define<Phase | null>();
const mergeSlot = new Compartment();
const pendingMark = Decoration.mark({ class: "cm-ai-pending" });
const pool = new AssistPool("edit", 6);
const cancels = new WeakMap<EditorView, () => void>();

const phaseField = StateField.define<Phase | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPhase)) return e.value;
    if (value?.kind === "pending" && tr.docChanged) {
      return { ...value, from: tr.changes.mapPos(value.from, 1), to: tr.changes.mapPos(value.to, -1) };
    }
    return value;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) =>
      v?.kind === "pending" && v.to > v.from ? Decoration.set([pendingMark.range(v.from, v.to)]) : Decoration.none,
    ),
    showPanel.from(f, (v) => (v ? (view) => phasePanel(view, v) : null)),
  ],
});

function button(label: string, title: string, run: () => void, primary = false) {
  const b = document.createElement("button");
  b.className = primary ? "cm-ai-btn primary" : "cm-ai-btn";
  b.textContent = label;
  b.title = title;
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = run;
  return b;
}

function phasePanel(view: EditorView, phase: Phase): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-ai-panel";
  const label = document.createElement("span");
  label.className = "cm-ai-label";
  const instruction = document.createElement("span");
  instruction.className = "cm-ai-instruction";
  instruction.textContent = `« ${phase.label} »`;
  dom.append(label, instruction);
  const render = (p: Phase) => {
    if (p.kind === "pending") {
      label.textContent = p.received ? `Claude réécrit… ${p.received} caractères` : "Claude réécrit…";
    } else {
      const n = getChunks(view.state)?.chunks.length ?? 0;
      label.textContent = `${n} modification${n > 1 ? "s" : ""} à revoir`;
    }
  };
  render(phase);
  if (phase.kind === "pending") {
    dom.append(button("Annuler", "Annuler la demande (Échap)", () => cancelEdit(view)));
  } else {
    dom.append(
      button("Tout accepter", "Garder toutes les modifications (Ctrl+Entrée)", () => acceptAll(view), true),
      button("Tout refuser", "Revenir au code d'origine (Échap)", () => rejectAll(view)),
    );
  }
  return {
    dom,
    top: true,
    update(u) {
      const p = u.state.field(phaseField, false);
      if (p && p.kind === phase.kind) render(p);
    },
  };
}

/** Boutons Accepter / Refuser de chaque bloc, en français. */
function chunkControl(type: "reject" | "accept", action: (e: MouseEvent) => void): HTMLElement {
  const b = document.createElement("button");
  b.className = `cm-ai-chunk ${type}`;
  b.textContent = type === "accept" ? "Accepter" : "Refuser";
  b.onmousedown = (e) => {
    e.preventDefault();
    action(e);
  };
  return b;
}

function reviewExtension(original: Text): Extension {
  return [
    unifiedMergeView({ original, mergeControls: chunkControl, gutter: true, syntaxHighlightDeletions: true }),
    // Plus aucun bloc en attente : la revue est finie.
    EditorView.updateListener.of((u) => {
      if (u.state.field(phaseField, false)?.kind === "review" && !getChunks(u.state)?.chunks.length) {
        queueMicrotask(() => finish(u.view));
      }
    }),
  ];
}

function finish(view: EditorView) {
  if (!view.state.field(phaseField, false)) return;
  view.dispatch({ effects: [setPhase.of(null), mergeSlot.reconfigure([])] });
  view.focus();
}

function acceptAll(view: EditorView): boolean {
  if (view.state.field(phaseField, false)?.kind !== "review") return false;
  finish(view);
  return true;
}

function rejectAll(view: EditorView): boolean {
  if (view.state.field(phaseField, false)?.kind !== "review") return false;
  const state = view.state;
  const original = getOriginalDoc(state);
  const changes = (getChunks(state)?.chunks ?? []).map((c) => ({
    from: c.fromB,
    to: Math.min(c.toB, state.doc.length),
    insert: original.sliceString(c.fromA, Math.min(c.toA, original.length)),
  }));
  if (changes.length) view.dispatch({ changes, userEvent: "ai.reject" });
  finish(view);
  return true;
}

function cancelEdit(view: EditorView): boolean {
  if (view.state.field(phaseField, false)?.kind !== "pending") return false;
  cancels.get(view)?.();
  view.dispatch({ effects: setPhase.of(null) });
  view.focus();
  return true;
}

/** Zone réécrite : la sélection étendue à des lignes entières, ou la ligne du curseur. */
function targetRange(state: EditorState) {
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from);
  // Sélection qui finit au début d'une ligne : cette ligne n'en fait pas partie.
  const lastPos = sel.to > sel.from && state.doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
  return { from: first.from, to: state.doc.lineAt(lastPos).to };
}

/** Ctrl+K : demande la consigne, envoie la zone à Claude puis ouvre la revue en diff. */
export async function inlineEdit(view: EditorView) {
  const path = view.state.facet(docPath);
  if (!path) return;
  if (view.state.field(phaseField, false)) {
    notifyInfo("Une modification par Claude est déjà en cours dans cet éditeur.");
    return;
  }
  const instruction = (await promptText("Modifier avec Claude : que faut-il changer ?"))?.trim();
  view.focus();
  if (!instruction) return;
  const { from, to } = targetRange(view.state);
  await runEdit(view, from, to, instruction, instruction);
}

/** Taille au-delà de laquelle un fichier entier n'est pas réécrit (réponse trop longue). */
const MAX_REWRITE = 40_000;

/**
 * « Appliquer » d'un bloc de code du panneau : Claude l'intègre à la sélection, ou au fichier
 * entier sans sélection ; le résultat passe par la même revue en diff que Ctrl+K.
 */
export function applySnippet(view: EditorView, code: string, lang: string) {
  if (view.state.field(phaseField, false)) {
    notifyInfo("Une modification par Claude est déjà en cours dans cet éditeur.");
    return;
  }
  const whole = view.state.selection.main.empty;
  const { from, to } = whole ? { from: 0, to: view.state.doc.length } : targetRange(view.state);
  if (to - from > MAX_REWRITE) {
    notifyWarning("Fichier trop long pour être réécrit d'un coup : sélectionnez la partie à modifier, puis recommencez.");
    return;
  }
  const instruction = [
    "Integrate the following code into the selected code. Change only what is needed to include it",
    "(replace the matching parts, add what is new) and keep everything else exactly as it is.",
    `\`\`\`\`${lang}`,
    code,
    "````",
  ].join("\n");
  void runEdit(view, from, to, instruction, whole ? "Appliquer le bloc de code au fichier" : "Appliquer le bloc de code à la sélection");
}

async function runEdit(view: EditorView, from: number, to: number, instruction: string, label: string) {
  const path = view.state.facet(docPath);
  if (!path) return;
  const state = view.state;
  const original = state.sliceDoc(from, to);
  const root = workspace();
  const prompt = editPrompt({
    path: relativeTo(root, path),
    language: languageName(path),
    doc: state.doc.toString(),
    from,
    to,
    instruction,
  });
  view.dispatch({ effects: setPhase.of({ kind: "pending", from, to, label, received: 0 }) });
  const job = pool.run({ cwd: root ?? parentOf(path), model: settings["claude.model"] }, prompt, (text) => {
    const p = view.state.field(phaseField, false);
    if (p?.kind === "pending") view.dispatch({ effects: setPhase.of({ ...p, received: text.length }) });
  });
  cancels.set(view, job.cancel);
  try {
    const raw = await job.promise;
    const phase = view.state.field(phaseField, false);
    if (raw === null || phase?.kind !== "pending") return;
    view.dispatch({ effects: setPhase.of(null) });
    if (view.state.sliceDoc(phase.from, phase.to) !== original) {
      notifyWarning("Le code a changé pendant la demande : modification de Claude abandonnée.");
      return;
    }
    const text = cleanEdit(raw, original);
    if (text === original) {
      notifyInfo("Claude n'a rien changé.");
      return;
    }
    const before = view.state.doc;
    view.dispatch({ changes: { from: phase.from, to: phase.to, insert: text }, userEvent: "ai.edit", scrollIntoView: true });
    view.dispatch({ effects: [setPhase.of({ kind: "review", label }), mergeSlot.reconfigure(reviewExtension(before))] });
  } catch (e) {
    if (view.state.field(phaseField, false)?.kind === "pending") view.dispatch({ effects: setPhase.of(null) });
    notifyError(`Modification par Claude impossible : ${e instanceof Error ? e.message : e}`);
  } finally {
    cancels.delete(view);
  }
}

editorHooks.extensions.push(
  phaseField,
  mergeSlot.of([]),
  Prec.highest(
    keymap.of([
      { key: "Mod-Enter", run: acceptAll },
      { key: "Escape", run: (v) => cancelEdit(v) || rejectAll(v) },
    ]),
  ),
);
