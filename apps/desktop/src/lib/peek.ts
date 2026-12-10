// Aperçu intégré (peek) : définitions ou références affichées sous la ligne du curseur, avec la
// liste des emplacements à gauche et le fichier cible en lecture seule à droite.
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, Prec, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, lineNumbers, WidgetType } from "@codemirror/view";
import { loadLanguage } from "./languages";
import { jumpHooks, locationsAt, type Location } from "./lsp";
import { notifyInfo, notifyWarning } from "./notify";
import { baseName, relativeTo } from "./paths";
import { settings } from "./settings";
import { editorTheme } from "./theme";
import { editorHooks, fileText, openFile, withView, workspace } from "./workspace";

export type PeekItem = Location & { endLine: number; endColumn: number };

interface Peek {
  /** Fin de la ligne sous laquelle l'aperçu est affiché. */
  pos: number;
  title: string;
  items: PeekItem[];
}

const setPeek = StateEffect.define<Peek | null>();

const peekField = StateField.define<Peek | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPeek)) return e.value;
    if (value && tr.docChanged) return { ...value, pos: tr.changes.mapPos(value.pos) };
    return value;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (peek): DecorationSet => {
      if (!peek) return Decoration.none;
      const builder = new RangeSetBuilder<Decoration>();
      builder.add(peek.pos, peek.pos, Decoration.widget({ widget: new PeekWidget(peek), block: true, side: 1 }));
      return builder.finish();
    }),
});

function closePeek(view: EditorView) {
  if (!view.state.field(peekField, false)) return false;
  view.dispatch({ effects: setPeek.of(null) });
  view.focus();
  return true;
}

/** Ouvre l'aperçu sous la ligne de `pos`. */
export function showPeek(view: EditorView, pos: number, title: string, items: PeekItem[]) {
  const line = view.state.doc.lineAt(pos);
  view.dispatch({
    effects: [setPeek.of({ pos: line.to, title, items }), EditorView.scrollIntoView(line.to, { y: "start", yMargin: 60 })],
  });
}

const targetMark = Decoration.mark({ class: "cm-peek-target" });
const targetLine = Decoration.line({ class: "cm-peek-line" });

class PeekWidget extends WidgetType {
  private preview: EditorView | null = null;
  private host: HTMLElement | null = null;
  private readonly language = new Compartment();

  constructor(readonly peek: Peek) {
    super();
  }

  eq(other: PeekWidget) {
    return other.peek === this.peek;
  }

  toDOM(view: EditorView) {
    const { peek } = this;
    const root = document.createElement("div");
    root.className = "cm-peek";
    root.tabIndex = -1;
    root.style.height = `${PEEK_HEIGHT}px`;

    const header = document.createElement("div");
    header.className = "cm-peek-header";
    const title = document.createElement("span");
    title.className = "cm-peek-title";
    const close = document.createElement("button");
    close.className = "cm-peek-close";
    close.textContent = "×";
    close.title = "Fermer (Échap)";
    close.onclick = () => closePeek(view);
    header.append(title, close);

    const body = document.createElement("div");
    body.className = "cm-peek-body";
    const list = document.createElement("div");
    list.className = "cm-peek-list";
    const host = document.createElement("div");
    host.className = "cm-peek-preview";
    this.host = host;
    body.append(list, host);
    root.append(header, body);

    const rows: HTMLElement[] = [];
    let current = -1;
    const open = (i: number) => {
      const item = peek.items[i];
      closePeek(view);
      void openFile(item.path, { line: item.line, column: item.column });
    };
    const select = async (i: number) => {
      if (i === current || !peek.items[i]) return;
      current = i;
      rows.forEach((r, j) => r.classList.toggle("selected", j === i));
      rows[i]?.scrollIntoView({ block: "nearest" });
      const item = peek.items[i];
      title.textContent = `${peek.title} · ${relativeTo(workspace(), item.path)}:${item.line}`;
      const text = await fileText(item.path).catch(() => null);
      if (current !== i) return;
      this.show(item, text ?? "(fichier illisible)", () => open(i));
    };

    // Liste groupée par fichier, avec le texte de chaque ligne.
    let lastFile = "";
    peek.items.forEach((item, i) => {
      if (item.path !== lastFile) {
        lastFile = item.path;
        const file = document.createElement("div");
        file.className = "cm-peek-file";
        file.textContent = baseName(item.path);
        file.title = item.path;
        list.append(file);
      }
      const row = document.createElement("div");
      row.className = "cm-peek-item";
      const num = document.createElement("span");
      num.className = "cm-peek-num";
      num.textContent = String(item.line);
      const code = document.createElement("span");
      code.className = "cm-peek-code";
      row.append(num, code);
      row.onclick = () => void select(i);
      row.ondblclick = () => open(i);
      rows.push(row);
      list.append(row);
      void fileText(item.path).then((t) => (code.textContent = t.split("\n")[item.line - 1]?.trim() ?? ""), () => {});
    });
    if (peek.items.length < 2) list.classList.add("single");

    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closePeek(view);
      else if (e.key === "ArrowDown") void select(Math.min(current + 1, peek.items.length - 1));
      else if (e.key === "ArrowUp") void select(Math.max(current - 1, 0));
      else if (e.key === "Enter") open(current);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });

    void select(0);
    queueMicrotask(() => root.focus({ preventScroll: true }));
    return root;
  }

  /** Affiche le fichier de l'élément dans l'éditeur en lecture seule, la cible au centre. */
  private show(item: PeekItem, text: string, open: () => void) {
    const host = this.host;
    if (!host) return;
    const state = EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        editorTheme(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        EditorState.readOnly.of(true),
        EditorView.theme({ "&": { fontSize: `${settings["editor.fontSize"]}px`, height: "100%" } }),
        this.language.of([]),
        EditorView.decorations.of(() => {
          const doc = state.doc;
          if (item.line > doc.lines) return Decoration.none;
          const from = Math.min(doc.line(item.line).from + item.column, doc.line(item.line).to);
          const endLine = doc.line(Math.min(item.endLine, doc.lines));
          const to = Math.max(from, Math.min(endLine.from + item.endColumn, endLine.to));
          const b = new RangeSetBuilder<Decoration>();
          b.add(doc.line(item.line).from, doc.line(item.line).from, targetLine);
          if (to > from) b.add(from, to, targetMark);
          return b.finish();
        }),
        EditorView.domEventHandlers({
          dblclick: () => {
            open();
            return true;
          },
        }),
      ],
    });
    if (this.preview) this.preview.setState(state);
    else this.preview = new EditorView({ state, parent: host });
    const preview = this.preview;
    const line = state.doc.line(Math.min(Math.max(item.line, 1), state.doc.lines));
    preview.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    void loadLanguage(item.path).then((lang) => {
      if (this.preview === preview && lang) preview.dispatch({ effects: this.language.reconfigure(lang) });
    });
  }

  get estimatedHeight() {
    return PEEK_HEIGHT;
  }

  ignoreEvent() {
    return true;
  }

  destroy() {
    this.preview?.destroy();
    this.preview = null;
  }
}

const PEEK_HEIGHT = 280;

async function peekAt(view: EditorView, kind: "definition" | "references") {
  const pos = view.state.selection.main.head;
  const items = await locationsAt(view, pos, kind);
  if (items === null) return void notifyWarning("Le serveur de langage ne fournit pas cette information.");
  if (!items.length) return void notifyInfo(kind === "definition" ? "Aucune définition trouvée." : "Aucune référence trouvée.");
  const word = view.state.wordAt(pos);
  const name = word ? view.state.sliceDoc(word.from, word.to) : "symbole";
  const title =
    kind === "definition"
      ? `Définition de « ${name} »`
      : `${items.length} référence${items.length > 1 ? "s" : ""} à « ${name} »`;
  showPeek(view, pos, title, items);
}

export function peekDefinition(): boolean {
  withView((view) => void peekAt(view, "definition"));
  return true;
}

export function peekReferences(): boolean {
  withView((view) => void peekAt(view, "references"));
  return true;
}

// Plusieurs définitions ou implémentations : affichées dans l'aperçu plutôt qu'ouvertes.
jumpHooks.many = (view, pos, title, items) => showPeek(view, pos, title, items);

editorHooks.extensions.push(
  peekField,
  Prec.high(
    keymap.of([
      { key: "Escape", run: closePeek },
      { key: "Alt-F12", run: peekDefinition },
      { key: "Shift-F12", run: peekReferences },
    ]),
  ),
);
