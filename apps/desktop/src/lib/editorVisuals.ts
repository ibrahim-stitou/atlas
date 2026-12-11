// Aides visuelles de l'éditeur : guides d'indentation, couleurs des paires de parenthèses,
// défilement collant (en-têtes des blocs englobants) et minimap.
import { foldable, getIndentUnit, highlightingFor, syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { highlightTree } from "@lezer/highlight";
import { guideLevels, indentColumns, minimapWindow } from "./editorVisualsLogic";

// ── Guides d'indentation ────────────────────────────────────────────────────

const guideDecos = new Map<string, Decoration>();
const guideDeco = (levels: number, unit: number) => {
  const key = `${levels}:${unit}`;
  let d = guideDecos.get(key);
  if (!d) guideDecos.set(key, (d = Decoration.line({ class: "cm-indent-guides", attributes: { style: `--indent-levels:${levels};--indent-unit:${unit}` } })));
  return d;
};

function buildGuides(view: EditorView): DecorationSet {
  const { state } = view;
  const unit = getIndentUnit(state);
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    const first = state.doc.lineAt(from).number;
    const last = state.doc.lineAt(to).number;
    // Un peu de contexte autour, pour les lignes vides en bord de zone visible.
    const start = Math.max(1, first - 50);
    const end = Math.min(state.doc.lines, last + 50);
    const cols: (number | null)[] = [];
    for (let n = start; n <= end; n++) cols.push(indentColumns(state.doc.line(n).text, state.tabSize));
    const levels = guideLevels(cols, unit);
    for (let n = first; n <= last; n++) {
      const l = levels[n - start];
      if (l > 0) builder.add(state.doc.line(n).from, state.doc.line(n).from, guideDeco(l, unit));
    }
  }
  return builder.finish();
}

const indentGuides = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildGuides(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.startState.tabSize !== u.state.tabSize) this.decorations = buildGuides(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

// ── Couleurs des paires de parenthèses ──────────────────────────────────────

const OPEN = new Set(["(", "[", "{"]);
const CLOSE = new Set([")", "]", "}"]);
const bracketMarks = [0, 1, 2].map((i) => Decoration.mark({ class: `cm-bracket-${i}` }));

type Node = NonNullable<ReturnType<ReturnType<typeof syntaxTree>["resolve"]>["parent"]>;
/** Nœud délimité par des parenthèses (son premier enfant ouvre, ou son dernier ferme). */
const isPair = (n: Node) => OPEN.has(n.firstChild?.name ?? "") || CLOSE.has(n.lastChild?.name ?? "");

function buildBrackets(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges)
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        if (!OPEN.has(ref.name) && !CLOSE.has(ref.name)) return;
        let depth = 0;
        for (let p = ref.node.parent?.parent; p; p = p.parent) if (isPair(p)) depth++;
        builder.add(ref.from, ref.to, bracketMarks[depth % 3]);
      },
    });
  return builder.finish();
}

const bracketColors = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildBrackets(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = buildBrackets(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

// ── Défilement collant ──────────────────────────────────────────────────────

const MAX_STICKY = 5;

/** Lignes d'en-tête des blocs qui englobent `line` et commencent au-dessus (du plus large au plus proche). */
export function stickyHeaders(state: EditorState, lineNumber: number): number[] {
  const line = state.doc.line(lineNumber);
  const indent = line.text.length - line.text.trimStart().length;
  const headers = new Set<number>();
  for (let n: Node | null = syntaxTree(state).resolveInner(line.from + indent, 1); n; n = n.parent) {
    const head = state.doc.lineAt(n.from);
    if (head.number >= lineNumber || headers.has(head.number)) continue;
    const range = foldable(state, head.from, head.to);
    if (range && range.to >= line.from) headers.add(head.number);
  }
  return [...headers].sort((a, b) => a - b).slice(-MAX_STICKY);
}

function highlightedLine(state: EditorState, from: number, to: number, parent: HTMLElement) {
  let pos = from;
  const text = (a: number, b: number, cls = "") => {
    if (b <= a) return;
    const span = document.createElement("span");
    if (cls) span.className = cls;
    span.textContent = state.doc.sliceString(a, b);
    parent.appendChild(span);
  };
  highlightTree(
    syntaxTree(state),
    { style: (tags) => highlightingFor(state, tags) },
    (a, b, cls) => {
      text(pos, a);
      text(a, b, cls);
      pos = b;
    },
    from,
    to,
  );
  text(pos, to);
}

const stickyScroll = ViewPlugin.fromClass(
  class {
    dom: HTMLElement;
    frame = 0;
    key = "";
    constructor(readonly view: EditorView) {
      this.dom = document.createElement("div");
      this.dom.className = "cm-sticky";
      this.dom.addEventListener("mousedown", (e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
        if (!row) return;
        e.preventDefault();
        const pos = view.state.doc.line(Number(row.dataset.line)).from;
        view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "start" }) });
        view.focus();
      });
      view.dom.appendChild(this.dom);
      view.scrollDOM.addEventListener("scroll", this.schedule);
      this.schedule();
    }
    schedule = () => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.render());
    };
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.geometryChanged) {
        this.key = "";
        this.schedule();
      }
    }
    render() {
      const { view } = this;
      const scroller = view.scrollDOM;
      const lineHeight = view.defaultLineHeight;
      const top = scroller.scrollTop - view.documentPadding.top;
      let headers: number[] = [];
      if (top > 0) {
        // La zone collante masque les premières lignes : on cherche sous elle (deux passes suffisent).
        for (let pass = 0; pass < 2; pass++) {
          const block = view.lineBlockAtHeight(top + headers.length * lineHeight + 1);
          const n = view.state.doc.lineAt(block.from).number;
          headers = stickyHeaders(view.state, n).filter((h) => view.lineBlockAt(view.state.doc.line(h).from).top < top + 1);
        }
      }
      const key = `${headers.join(",")}|${scroller.scrollLeft}`;
      if (key === this.key) return;
      this.key = key;
      this.dom.replaceChildren();
      this.dom.style.display = headers.length ? "" : "none";
      if (!headers.length) return;
      const content = getComputedStyle(view.contentDOM);
      const gutters = view.dom.querySelector<HTMLElement>(".cm-gutters");
      // Le code commence au même endroit que dans l'éditeur (après la marge).
      const gutterWidth = view.contentDOM.getBoundingClientRect().left - view.dom.getBoundingClientRect().left + scroller.scrollLeft;
      Object.assign(this.dom.style, {
        fontFamily: content.fontFamily,
        fontSize: content.fontSize,
        fontFeatureSettings: content.fontFeatureSettings,
        lineHeight: `${lineHeight}px`,
        top: `${scroller.offsetTop}px`,
      });
      for (const h of headers) {
        const line = view.state.doc.line(h);
        const row = document.createElement("div");
        row.className = "cm-sticky-line";
        row.dataset.line = String(h);
        const num = document.createElement("span");
        num.className = "cm-sticky-num";
        num.style.width = `${gutterWidth}px`;
        num.textContent = gutters?.querySelector(".cm-lineNumbers") ? String(h) : "";
        const code = document.createElement("span");
        code.className = "cm-sticky-code";
        code.style.transform = `translateX(${-scroller.scrollLeft}px)`;
        highlightedLine(view.state, line.from, line.to, code);
        row.append(num, code);
        this.dom.appendChild(row);
      }
    }
    destroy() {
      cancelAnimationFrame(this.frame);
      this.view.scrollDOM.removeEventListener("scroll", this.schedule);
      this.dom.remove();
    }
  },
);

// ── Minimap ─────────────────────────────────────────────────────────────────

const MINIMAP_WIDTH = 90;
const PITCH = 2;

const minimapPlugin = ViewPlugin.fromClass(
  class {
    canvas: HTMLCanvasElement;
    frame = 0;
    first = 0;
    constructor(readonly view: EditorView) {
      this.canvas = document.createElement("canvas");
      this.canvas.className = "cm-minimap";
      this.canvas.style.width = `${MINIMAP_WIDTH}px`;
      this.canvas.title = "";
      const seek = (e: MouseEvent) => {
        const rect = this.canvas.getBoundingClientRect();
        const line = Math.min(view.state.doc.lines, Math.max(1, Math.floor(this.first + (e.clientY - rect.top) / PITCH) + 1));
        const block = view.lineBlockAt(view.state.doc.line(line).from);
        view.scrollDOM.scrollTop = block.top + view.documentPadding.top - view.scrollDOM.clientHeight / 2;
      };
      this.canvas.addEventListener("mousedown", (e) => {
        e.preventDefault();
        seek(e);
        const move = (m: MouseEvent) => seek(m);
        const up = () => {
          window.removeEventListener("mousemove", move);
          window.removeEventListener("mouseup", up);
        };
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", up);
      });
      view.dom.classList.add("cm-has-minimap");
      view.dom.appendChild(this.canvas);
      view.scrollDOM.addEventListener("scroll", this.schedule);
      this.schedule();
    }
    schedule = () => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.draw());
    };
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.geometryChanged) this.schedule();
    }
    draw() {
      const { view, canvas } = this;
      const scroller = view.scrollDOM;
      const height = scroller.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      canvas.style.top = `${scroller.offsetTop}px`;
      canvas.style.height = `${height}px`;
      if (canvas.width !== MINIMAP_WIDTH * dpr || canvas.height !== Math.round(height * dpr)) {
        canvas.width = MINIMAP_WIDTH * dpr;
        canvas.height = Math.round(height * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, MINIMAP_WIDTH, height);
      const doc = view.state.doc;
      const top = Math.max(0, scroller.scrollTop - view.documentPadding.top);
      const firstVisible = doc.lineAt(view.lineBlockAtHeight(top).from).number - 1;
      const lastVisible = doc.lineAt(view.lineBlockAtHeight(top + height).from).number;
      const range = scroller.scrollHeight - scroller.clientHeight;
      const w = minimapWindow({
        lines: doc.lines,
        pitch: PITCH,
        height,
        scrollRatio: range > 0 ? scroller.scrollTop / range : 0,
        firstVisible,
        visibleLines: lastVisible - firstVisible,
      });
      this.first = w.first;
      const color = getComputedStyle(view.contentDOM).color;
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.45;
      const tab = view.state.tabSize;
      const last = Math.min(doc.lines, w.first + Math.ceil(height / PITCH));
      for (let n = w.first + 1; n <= last; n++) {
        const text = doc.line(n).text;
        const y = (n - 1 - w.first) * PITCH;
        let col = 0;
        let runStart = -1;
        for (let i = 0; i <= text.length && col < MINIMAP_WIDTH; i++) {
          const ch = text[i];
          const blank = ch === undefined || ch === " " || ch === "\t";
          if (!blank && runStart < 0) runStart = col;
          if (blank && runStart >= 0) {
            ctx.fillRect(runStart, y, col - runStart, PITCH - 0.5);
            runStart = -1;
          }
          col += ch === "\t" ? tab - (col % tab) : 1;
        }
      }
      ctx.globalAlpha = 0.12;
      ctx.fillRect(0, w.sliderTop, MINIMAP_WIDTH, w.sliderHeight);
      ctx.globalAlpha = 1;
    }
    destroy() {
      cancelAnimationFrame(this.frame);
      this.view.scrollDOM.removeEventListener("scroll", this.schedule);
      this.view.dom.classList.remove("cm-has-minimap");
      this.canvas.remove();
    }
  },
);

const minimapTheme = EditorView.theme({
  "&.cm-has-minimap .cm-scroller": { marginRight: `${MINIMAP_WIDTH}px` },
});

export const editorVisuals = (o: { guides: boolean; brackets: boolean; sticky: boolean; minimap: boolean }): Extension => [
  o.guides ? indentGuides : [],
  o.brackets ? bracketColors : [],
  o.sticky ? stickyScroll : [],
  o.minimap ? [minimapPlugin, minimapTheme] : [],
];
