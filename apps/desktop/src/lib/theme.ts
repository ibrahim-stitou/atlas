// Application du thème de couleur : variables CSS de l'interface, thème CodeMirror (couleurs
// et coloration syntaxique), aperçu temporaire pendant le choix d'un thème.
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { createEffect, createMemo, createRoot, createSignal } from "solid-js";
import { settings } from "./settings";
import { type ColorTheme, rememberExtensionTheme, resolveTheme } from "./themes";

const media = window.matchMedia("(prefers-color-scheme: dark)");
const [systemDark, setSystemDark] = createSignal(media.matches);
media.addEventListener("change", (e) => setSystemDark(e.matches));

/** Thème montré à l'essai (survol dans les paramètres, flèches dans la palette), ou null. */
export const [previewTheme, setPreviewTheme] = createSignal<string | null>(null);

const current = createRoot(() =>
  createMemo(() =>
    resolveTheme(
      previewTheme() ?? settings["workbench.colorTheme"],
      systemDark(),
      settings["workbench.preferredDarkTheme"],
      settings["workbench.preferredLightTheme"],
    ),
  ),
);

/** Thème effectif (aperçu compris). */
export const activeTheme = current;
/** Vrai si le thème effectif est sombre. */
export const isDark = () => current().dark;

const built = new Map<string, Extension>();

/** Thème CodeMirror du thème effectif (construit une fois par thème). */
export function editorTheme(): Extension {
  const theme = current();
  let ext = built.get(theme.id);
  if (!ext) built.set(theme.id, (ext = buildEditorTheme(theme)));
  return ext;
}

function buildEditorTheme(theme: ColorTheme): Extension {
  const { ui, editor, syntax: s } = theme;
  const view = EditorView.theme(
    {
      "&": { color: ui.fg, backgroundColor: ui.bg },
      ".cm-content": { caretColor: editor.cursor },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: editor.cursor },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        { backgroundColor: editor.selection },
      ".cm-activeLine": { backgroundColor: editor.activeLine },
      ".cm-activeLineGutter": { backgroundColor: editor.activeLine, color: ui.fgStrong },
      ".cm-gutters": { backgroundColor: ui.bg, color: s.comment, border: "none" },
      ".cm-panels": { backgroundColor: ui.bgAlt, color: ui.fg },
      ".cm-panels.cm-panels-top": { borderBottom: `1px solid ${ui.border}` },
      ".cm-panels.cm-panels-bottom": { borderTop: `1px solid ${ui.border}` },
      ".cm-searchMatch": { backgroundColor: `${ui.accent}40`, outline: `1px solid ${ui.accent}80` },
      ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: `${ui.accent}70` },
      ".cm-selectionMatch": { backgroundColor: `${editor.selection}aa` },
      "&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": {
        backgroundColor: editor.selection,
        outline: `1px solid ${s.comment}`,
      },
      ".cm-foldPlaceholder": { backgroundColor: "transparent", border: "none", color: s.comment },
      ".cm-tooltip": { border: `1px solid ${ui.border}`, backgroundColor: ui.bgAlt, color: ui.fg },
      ".cm-tooltip .cm-tooltip-arrow:before": { borderTopColor: "transparent", borderBottomColor: "transparent" },
      ".cm-tooltip .cm-tooltip-arrow:after": { borderTopColor: ui.bgAlt, borderBottomColor: ui.bgAlt },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: ui.bgHover, color: ui.fgStrong },
    },
    { dark: theme.dark },
  );
  const style = HighlightStyle.define([
    { tag: [t.keyword, t.moduleKeyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: s.keyword },
    { tag: [t.name, t.variableName, t.character, t.deleted], color: s.variable },
    { tag: [t.propertyName, t.macroName], color: s.property },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: s.func },
    { tag: [t.typeName, t.className, t.namespace, t.self, t.changed, t.annotation], color: s.type },
    { tag: [t.number, t.bool, t.atom, t.special(t.variableName)], color: s.number },
    { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: s.constant },
    { tag: [t.string, t.inserted, t.processingInstruction], color: s.string },
    { tag: [t.regexp, t.escape, t.special(t.string)], color: s.regexp },
    { tag: [t.operator, t.url], color: s.operator },
    { tag: [t.definition(t.name), t.separator, t.punctuation, t.bracket], color: ui.fg },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: s.comment, fontStyle: "italic" },
    { tag: [t.meta, t.documentMeta], color: s.meta },
    { tag: t.tagName, color: s.tag },
    { tag: t.attributeName, color: s.attribute },
    { tag: t.heading, color: s.heading, fontWeight: "bold" },
    { tag: t.link, color: s.link, textDecoration: "underline" },
    { tag: t.strong, fontWeight: "bold" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.strikethrough, textDecoration: "line-through" },
    { tag: t.invalid, color: s.invalid },
  ]);
  return [view, syntaxHighlighting(style)];
}

/** Variables CSS de l'interface. */
function applyUi(theme: ColorTheme) {
  const root = document.documentElement;
  const vars: Record<string, string> = {
    "--bg": theme.ui.bg,
    "--bg-alt": theme.ui.bgAlt,
    "--bg-hover": theme.ui.bgHover,
    "--border": theme.ui.border,
    "--fg": theme.ui.fg,
    "--fg-strong": theme.ui.fgStrong,
    "--accent": theme.ui.accent,
    "--ok": theme.ui.ok,
    "--err": theme.ui.err,
    "--warn": theme.ui.warn,
    "--selection": theme.editor.selection,
  };
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  root.dataset.theme = theme.dark ? "dark" : "light";
}

createRoot(() =>
  createEffect(() => {
    applyUi(current());
    if (!previewTheme()) rememberExtensionTheme(current());
  }),
);
createRoot(() => createEffect(() => (document.documentElement.dataset.density = settings["workbench.density"])));
