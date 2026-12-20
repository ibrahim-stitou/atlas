// API 0.1.1 des extensions avec code, côté Atlas : questions à l'utilisateur (choix, saisie,
// confirmation), texte dans la barre d'état, décorations de l'éditeur, modifications d'un fichier,
// ouverture d'un fichier, commande lancée dans un terminal. Les droits sont vérifiés par l'hôte.
import { type EditorState, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { createSignal } from "solid-js";
import { applyTextEdits } from "./extensionsLogic";
import { fs } from "./ipc";
import { type Position, toOffset } from "./lsp";
import { commandArgs } from "./taskLogic";
import { defaultProfile, loadProfiles, openTerminal } from "./terminals";
import { openPick } from "./ui";
import { activePath, docPath, eachView, editorHooks, openFile, reloadCleanTabs, withView } from "./workspace";

// ── Questions à l'utilisateur ───────────────────────────────────────────────

/** Choix dans la palette ; null si l'utilisateur ferme sans choisir. */
export function pickFrom(placeholder: string, items: { id: string; label: string; detail?: string }[]): Promise<string | null> {
  return new Promise((resolve) =>
    openPick({
      placeholder,
      items: items.map((i) => ({ id: i.id, label: i.label, detail: i.detail ?? undefined })),
      onAccept: (id) => resolve(id),
      onCancel: () => resolve(null),
    }),
  );
}

/** `window.ask` : le message, puis les réponses proposées (« OK » s'il n'y en a pas). */
export function askChoice(extensionName: string, message: string, choices: string[]): Promise<string | null> {
  const list = choices.length ? choices : ["OK"];
  return pickFrom(`${extensionName} : ${message}`, list.map((c) => ({ id: c, label: c })));
}

// ── Barre d'état ────────────────────────────────────────────────────────────

export interface ExtensionStatus {
  extension: string;
  text: string;
  tooltip?: string;
}

const [extensionStatus, setExtensionStatus] = createSignal<ExtensionStatus[]>([]);
export { extensionStatus };

/** Texte de l'extension dans la barre d'état ; `text` null le retire. */
export function setStatusOf(extension: string, text: string | null, tooltip: string | null) {
  setExtensionStatus((list) => {
    const rest = list.filter((s) => s.extension !== extension);
    return text ? [...rest, { extension, text, tooltip: tooltip ?? undefined }] : rest;
  });
}

/** Extension désactivée ou retirée : son texte et ses décorations disparaissent. */
export function forgetExtension(extension: string) {
  setStatusOf(extension, null, null);
  for (const [path, byKey] of decorationStore) {
    for (const key of [...byKey.keys()]) if (key.startsWith(`${extension}\n`)) byKey.delete(key);
    if (!byKey.size) decorationStore.delete(path);
  }
  eachView((v) => v.dispatch({ effects: redraw.of(null) }));
}

// ── Décorations ─────────────────────────────────────────────────────────────

interface LspRange {
  start: Position;
  end: Position;
}

export interface ExtensionDecoration {
  range: LspRange;
  style: "highlight" | "underline" | "faded";
  hover?: string | null;
  after?: string | null;
}

const samePath = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/** Chemin donné par l'hôte (`racine\\relatif` sous Windows) → séparateurs d'Atlas. */
const fromHost = (p: string) => (/^[A-Za-z]:/.test(p) ? p.replace(/\\/g, "/") : p);

/** Chemin complet normalisé → (extension + clé) → décorations, telles que l'extension les a données. */
const decorationStore = new Map<string, Map<string, ExtensionDecoration[]>>();
const redraw = StateEffect.define<null>();

class AfterText extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: AfterText) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-ext-after";
    span.textContent = this.text;
    return span;
  }
}

function build(state: EditorState): DecorationSet {
  const path = state.facet(docPath);
  const byKey = path ? decorationStore.get(samePath(path)) : undefined;
  if (!byKey?.size) return Decoration.none;
  const doc: Text = state.doc;
  const ranges = [];
  for (const list of byKey.values()) {
    for (const d of list) {
      const from = toOffset(doc, d.range.start);
      const to = Math.max(from, toOffset(doc, d.range.end));
      const attributes: Record<string, string> = d.hover ? { title: d.hover } : {};
      if (to > from) ranges.push(Decoration.mark({ class: `cm-ext-${d.style}`, attributes }).range(from, to));
      if (d.after) ranges.push(Decoration.widget({ widget: new AfterText(d.after), side: 1 }).range(to));
    }
  }
  return Decoration.set(ranges, true);
}

const decorationField = StateField.define<DecorationSet>({
  create: build,
  update(value, tr) {
    if (tr.effects.some((e) => e.is(redraw))) return build(tr.state);
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (f) => EditorView.decorations.from(f),
});
editorHooks.extensions.push(decorationField);

/** Décorations `key` de l'extension pour `path` (chemin complet) ; une liste vide les retire. */
export function setDecorationsOf(extension: string, path: string, key: string, list: ExtensionDecoration[]) {
  const norm = samePath(path);
  const byKey = decorationStore.get(norm) ?? new Map<string, ExtensionDecoration[]>();
  if (list.length) byKey.set(`${extension}\n${key}`, list);
  else byKey.delete(`${extension}\n${key}`);
  if (byKey.size) decorationStore.set(norm, byKey);
  else decorationStore.delete(norm);
  eachView((v) => {
    const p = v.state.facet(docPath);
    if (p && samePath(p) === norm) v.dispatch({ effects: redraw.of(null) });
  });
}

// ── Fichiers ────────────────────────────────────────────────────────────────

export interface TextEditJson {
  range: LspRange;
  newText: string;
}

/** `editor.applyEdits` : dans l'éditeur si le fichier est affiché (annulable), sinon sur le disque. */
export async function applyEditsTo(path: string, edits: TextEditJson[]) {
  path = fromHost(path);
  const shown = activePath();
  if (shown && samePath(shown) === samePath(path)) {
    let done = false;
    withView((v) => {
      const doc = v.state.doc;
      v.dispatch({
        changes: edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText.replace(/\r\n?/g, "\n") })),
        userEvent: "extension.edit",
      });
      done = true;
    });
    if (done) return;
  }
  const text = await fs.readFile(path);
  await fs.writeFile(path, applyTextEdits(text.replace(/\r\n/g, "\n"), edits));
  await reloadCleanTabs();
}

/** `editor.openFile` : ligne comptée à partir de 0 par l'API, de 1 par Atlas. */
export async function openFileAt(path: string, line: number | null) {
  await openFile(fromHost(path), line === null ? undefined : { line: line + 1 });
}

// ── Terminal ────────────────────────────────────────────────────────────────

/** `terminal.run` : la commande, dans un nouveau terminal d'Atlas, avec le shell par défaut. */
export async function runInTerminal(title: string, commandLine: string, cwd: string) {
  // WSL exécuterait la commande sous Linux, loin des outils Windows du projet (comme les tâches).
  let profile = await defaultProfile();
  if (profile?.id === "wsl") profile = (await loadProfiles()).find((p) => p.id !== "wsl") ?? profile;
  const pane = openTerminal({ title, cwd: fromHost(cwd), shell: profile ? { program: profile.program, args: commandArgs(profile.id, commandLine) } : undefined });
  if (!pane) throw new Error("terminal refusé");
}
