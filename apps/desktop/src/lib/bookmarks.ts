// Signets : lignes marquées (Ctrl+Alt+K), suivies pendant la frappe et gardées par projet.
import { type EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";
import { createSignal } from "solid-js";
import { type BookmarkMap, nextBookmark, toggled } from "./navLogic";
import { notifyInfo } from "./notify";
import { baseName, relativeTo } from "./paths";
import { openPick } from "./ui";
import { activePath, docPath, eachView, editorHooks, fileText, openFile, withView, workspace } from "./workspace";

const storageKey = () => `lumen.bookmarks:${workspace() ?? ""}`;

function load(): BookmarkMap {
  try {
    return JSON.parse(localStorage.getItem(storageKey()) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** Signets connus (incrémenté à chaque changement, pour les vues qui en dépendent). */
export const [bookmarkTick, setBookmarkTick] = createSignal(0);

function store(path: string, lines: number[]) {
  const all = load();
  if (lines.length) all[path] = lines;
  else delete all[path];
  localStorage.setItem(storageKey(), JSON.stringify(all));
  setBookmarkTick((n) => n + 1);
}

const marker = new (class extends GutterMarker {
  elementClass = "cm-bookmark";
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bookmark-mark";
    return el;
  }
})();

const setLines = StateEffect.define<number[]>();

function build(state: EditorState, lines: readonly number[]) {
  const doc = state.doc;
  return RangeSet.of(
    lines.filter((l) => l >= 1 && l <= doc.lines).map((l) => marker.range(doc.line(l).from)),
    true,
  );
}

function linesOf(state: EditorState): number[] {
  const out = new Set<number>();
  state.field(bookmarkField).between(0, state.doc.length, (from) => void out.add(state.doc.lineAt(from).number));
  return [...out].sort((a, b) => a - b);
}

const bookmarkField = StateField.define<RangeSet<GutterMarker>>({
  create: (state) => build(state, load()[state.facet(docPath) ?? ""] ?? []),
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setLines)) return build(tr.state, e.value);
    return tr.docChanged ? set.map(tr.changes) : set;
  },
});

editorHooks.extensions.push(
  bookmarkField,
  gutter({ class: "cm-bookmark-gutter", markers: (v) => v.state.field(bookmarkField) }),
  // Lignes décalées par la frappe : la liste gardée suit.
  EditorView.updateListener.of((u) => {
    if (!u.docChanged) return;
    const path = u.state.facet(docPath);
    if (!path) return;
    const before = linesOf(u.startState);
    const after = linesOf(u.state);
    if (before.join() !== after.join()) store(path, after);
  }),
);

/** Ajoute ou retire le signet de la ligne du curseur. */
export function toggleBookmark() {
  withView((v) => {
    const path = v.state.facet(docPath);
    if (!path) return;
    const lines = toggled(linesOf(v.state), v.state.doc.lineAt(v.state.selection.main.head).number);
    v.dispatch({ effects: setLines.of(lines) });
    store(path, lines);
  });
}

async function goTo(b: { path: string; line: number } | null) {
  if (b) await openFile(b.path, { line: b.line });
  else notifyInfo("Aucun signet. Ctrl+Alt+K pour en poser un.");
}

function here() {
  let at: { path: string; line: number } | null = null;
  withView((v) => {
    const path = v.state.facet(docPath);
    if (path) at = { path, line: v.state.doc.lineAt(v.state.selection.main.head).number };
  });
  return at ?? { path: activePath() ?? "", line: 0 };
}

export const nextBookmarkJump = () => void goTo(nextBookmark(load(), here(), 1));
export const previousBookmarkJump = () => void goTo(nextBookmark(load(), here(), -1));

/** Efface tous les signets du projet (vues ouvertes comprises). */
export function clearBookmarks() {
  localStorage.removeItem(storageKey());
  setBookmarkTick((n) => n + 1);
  eachView((v) => v.dispatch({ effects: setLines.of([]) }));
}

/** Liste des signets du projet dans la palette. */
export async function listBookmarks() {
  const all = load();
  const items = Object.keys(all)
    .sort()
    .flatMap((path) => all[path].map((line) => ({ path, line })));
  if (!items.length) return void notifyInfo("Aucun signet. Ctrl+Alt+K pour en poser un.");
  // Texte de chaque ligne, pour reconnaître le signet.
  const texts = new Map<string, string[]>();
  for (const path of Object.keys(all)) texts.set(path, (await fileText(path).catch(() => "")).split("\n"));
  openPick({
    placeholder: "Signets : aller à…",
    items: items.map((b, i) => ({
      id: String(i),
      label: `${baseName(b.path)}:${b.line}  ${(texts.get(b.path)?.[b.line - 1] ?? "").trim().slice(0, 80)}`,
      detail: relativeTo(workspace(), b.path),
    })),
    onAccept: (id) => void goTo(items[Number(id)] ?? null),
  });
}
