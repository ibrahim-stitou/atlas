// Texte fantôme : après une pause de frappe, Claude propose la suite du code en gris.
// Tab accepte, Ctrl+→ accepte un mot, Échap refuse ; continuer à taper la même chose la garde.
import { Annotation, EditorSelection, Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, WidgetType } from "@codemirror/view";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { canSuggestAt, cleanCompletion, completionPrompt, nextWord } from "./aiLogic";
import { AssistPool } from "./assist";
import { t } from "./i18n";
import { languageName } from "./languages";
import { notifyInfo, notifyWarning } from "./notify";
import { baseName, parentOf, relativeTo } from "./paths";
import { settings, updateSetting } from "./settings";
import { activePath, docPath, editorHooks, tabs, workspace } from "./workspace";

interface Suggestion {
  pos: number;
  text: string;
}

/** État affiché dans la barre d'état. */
export const [suggestState, setSuggestState] = createSignal<"idle" | "loading" | "error">("idle");

const setSuggestion = StateEffect.define<Suggestion | null>();
const accepting = Annotation.define<boolean>();

const suggestionField = StateField.define<Suggestion | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSuggestion)) return e.value;
    if (!value) return null;
    if (tr.docChanged) {
      // Frappe identique au début de la suggestion : on garde le reste.
      let typed: string | null = null;
      let at = -1;
      let simple = true;
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        if (typed !== null || fromA !== toA) simple = false;
        typed = inserted.toString();
        at = fromA;
      });
      if (simple && typed !== null && at === value.pos && value.text.startsWith(typed)) {
        const rest = value.text.slice((typed as string).length);
        return rest ? { pos: value.pos + (typed as string).length, text: rest } : null;
      }
      return null;
    }
    if (tr.selection && tr.state.selection.main.head !== value.pos) return null;
    return value;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (s): DecorationSet =>
      s ? Decoration.set([Decoration.widget({ widget: new GhostWidget(s.text), side: 1 }).range(s.pos)]) : Decoration.none,
    ),
});

class GhostWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: GhostWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-ghost";
    span.textContent = this.text;
    span.title = "Tab : accepter · Ctrl+→ : un mot · Échap : refuser";
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

function insert(view: EditorView, text: string): boolean {
  const s = view.state.field(suggestionField, false);
  if (!s || !text) return false;
  view.dispatch({
    changes: { from: s.pos, insert: text },
    selection: EditorSelection.cursor(s.pos + text.length),
    annotations: [accepting.of(true)],
    userEvent: "input.complete",
    scrollIntoView: true,
  });
  return true;
}

const acceptAll = (view: EditorView) => insert(view, view.state.field(suggestionField, false)?.text ?? "");
const acceptWord = (view: EditorView) => {
  const s = view.state.field(suggestionField, false);
  return s ? insert(view, nextWord(s.text)) : false;
};
const dismiss = (view: EditorView) => {
  if (!view.state.field(suggestionField, false)) return false;
  view.dispatch({ effects: setSuggestion.of(null) });
  return true;
};

const pool = new AssistPool("complete", 12);
let warned = false;

let consentAsked = false;

/**
 * Les suggestions envoient le code autour du curseur à Claude : rien ne part (et aucun processus
 * n'est lancé) avant un accord explicite, demandé une fois par une notification.
 */
function consented(): boolean {
  if (settings["editor.inlineSuggestConsent"]) return true;
  if (!consentAsked) {
    consentAsked = true;
    notifyInfo(
      t("Suggestions en ligne : Claude peut proposer la suite du code pendant la saisie. Le code autour du curseur est alors envoyé à Claude par votre Claude Code."),
      [
        { label: t("Activer"), run: () => void updateSetting("editor.inlineSuggestConsent", true) },
        { label: t("Désactiver"), run: () => void updateSetting("editor.inlineSuggest", false) },
      ],
    );
  }
  return false;
}

const plugin = ViewPlugin.define((view) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | null = null;

  const abort = () => {
    clearTimeout(timer);
    cancel?.();
    cancel = null;
  };

  const request = async () => {
    const state = view.state;
    const path = state.facet(docPath);
    const sel = state.selection.main;
    if (!path || !sel.empty || state.selection.ranges.length > 1 || !view.hasFocus) return;
    const line = state.doc.lineAt(sel.head);
    if (!canSuggestAt(line.text.slice(0, sel.head - line.from), line.text.slice(sel.head - line.from))) return;
    const doc = state.doc.toString();
    const root = workspace();
    const prompt = completionPrompt({
      path: relativeTo(root, path),
      language: languageName(path),
      doc,
      cursor: sel.head,
      openFiles: tabs.filter((t) => t.path !== path).map((t) => baseName(t.path)),
    });
    const config = { cwd: root ?? parentOf(path), model: settings["claude.completionModel"] };
    const job = pool.run(config, prompt);
    cancel = job.cancel;
    setSuggestState("loading");
    try {
      const raw = await job.promise;
      if (raw === null || view.state.doc !== state.doc || view.state.selection.main.head !== sel.head) return;
      const text = cleanCompletion(raw, doc.slice(0, sel.head), doc.slice(sel.head));
      if (text) view.dispatch({ effects: setSuggestion.of({ pos: sel.head, text }) });
      setSuggestState("idle");
    } catch (e) {
      setSuggestState("error");
      if (!warned) {
        warned = true;
        notifyWarning(`Suggestions en ligne indisponibles : ${e instanceof Error ? e.message : e}`);
      }
    } finally {
      if (cancel === job.cancel) cancel = null;
      if (suggestState() === "loading") setSuggestState("idle");
    }
  };

  return {
    update(u) {
      if (!u.docChanged && !u.selectionSet) return;
      // Frappe absorbée par la suggestion, ou suggestion acceptée : pas de nouvelle demande.
      const kept = u.state.field(suggestionField, false);
      abort();
      if (!settings["editor.inlineSuggest"] || !u.docChanged || kept) return;
      if (u.transactions.some((tr) => tr.annotation(accepting))) return;
      if (!u.transactions.some((tr) => tr.isUserEvent("input") || tr.isUserEvent("delete"))) return;
      if (!consented()) return;
      timer = setTimeout(() => void request(), settings["editor.inlineSuggestDelay"]);
    },
    destroy: abort,
  };
});

/** Arrête les processus de complétion (réglage désactivé, dossier changé). */
export function stopInlineSuggest() {
  pool.dispose();
  warned = false;
  setSuggestState("idle");
}

export function inlineSuggest(): Extension {
  return [
    suggestionField,
    plugin,
    Prec.highest(
      keymap.of([
        { key: "Tab", run: acceptAll },
        { key: "Mod-ArrowRight", run: acceptWord },
        { key: "Escape", run: dismiss },
      ]),
    ),
  ];
}

editorHooks.extensions.push(inlineSuggest());

createRoot(() => {
  // Processus lancé dès l'ouverture d'un fichier : la première suggestion n'attend pas le démarrage.
  createEffect(
    on([() => settings["editor.inlineSuggest"] && settings["editor.inlineSuggestConsent"], activePath, workspace, () => settings["claude.completionModel"]] as const, ([enabled, path, root, model]) => {
      if (!enabled) return stopInlineSuggest();
      if (path) pool.warm({ cwd: root ?? parentOf(path), model });
    }),
  );
});
