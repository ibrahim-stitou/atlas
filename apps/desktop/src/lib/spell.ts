// Correcteur orthographique de l'éditeur : commentaires et chaînes « en phrase » du code, tout le
// texte en Markdown et en texte brut. Dictionnaires Hunspell côté Rust (français, anglais) ;
// dictionnaire du projet dans .atlas/dictionary.txt (et les mots de cspell.json).

import { language, syntaxTree } from "@codemirror/language";
import { StateEffect, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, hoverTooltip, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { fs, spell } from "./ipc";
import { addToWordList, cspellWords, looksLikeProse, parseWordList, proseWords, type Word } from "./spellLogic";
import { t } from "./i18n";

/** Résultats déjà connus, par langues : mot → inconnu ? */
const cache = new Map<string, boolean>();
let projectWords = new Set<string>();
let projectRoot: string | null = null;
const ignored = new Set<string>();
const live = new Set<SpellPlugin>();
const refresh = StateEffect.define<null>();

const key = (langs: string[], w: string) => `${langs.join(",")}|${w}`;
const accepted = (w: string) => projectWords.has(w.toLowerCase()) || ignored.has(w);

/** Fichiers vérifiés en entier (pas seulement commentaires et chaînes). */
const PROSE_FILE = /(\.(txt|md|markdown|mdx|rst|adoc)|^[^.]*)$/i;
const CODE_IN_PROSE = /Code|URL|HTML|Autolink|LinkLabel|LinkDestination|Frontmatter|YAML/;

/** Portions de texte à vérifier dans la partie visible. */
function regions(view: EditorView, path: string | null): { from: number; to: number }[] {
  const state = view.state;
  const lang = state.facet(language);
  const out: { from: number; to: number }[] = [];
  for (const { from, to } of view.visibleRanges) {
    if (!lang) {
      const name = path?.split(/[\\/]/).pop() ?? "";
      if (PROSE_FILE.test(name)) out.push({ from, to });
      continue;
    }
    if (lang.name === "markdown") {
      // Tout, sauf le code, les liens et le HTML.
      let at = from;
      syntaxTree(state).iterate({
        from,
        to,
        enter: (n) => {
          if (!CODE_IN_PROSE.test(n.name)) return;
          if (n.from > at) out.push({ from: at, to: n.from });
          at = Math.max(at, n.to);
          return false;
        },
      });
      if (at < to) out.push({ from: at, to });
      continue;
    }
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        if (/Comment/.test(n.name)) {
          out.push({ from: n.from, to: n.to });
          return false;
        }
        if (/String|Template|Docstring/.test(n.name)) {
          if (n.to - n.from < 4000 && looksLikeProse(state.sliceDoc(n.from, n.to))) out.push({ from: n.from, to: n.to });
          return false;
        }
      },
    });
  }
  return out;
}

function collect(state: EditorState, parts: { from: number; to: number }[]): Word[] {
  const words: Word[] = [];
  const seen = new Set<number>();
  for (const r of parts) {
    for (const w of proseWords(state.sliceDoc(r.from, r.to))) {
      const from = r.from + w.from;
      if (seen.has(from)) continue;
      seen.add(from);
      words.push({ from, to: r.from + w.to, word: w.word });
    }
  }
  return words.sort((a, b) => a.from - b.from);
}

const mark = Decoration.mark({ class: "cm-spell-error" });

class SpellPlugin {
  decorations: DecorationSet = Decoration.none;
  /** Mots mal orthographiés affichés (positions dans le document). */
  flagged: Word[] = [];
  private words: Word[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;

  constructor(
    readonly view: EditorView,
    private langs: string[],
    private pathOf: (s: EditorState) => string | null,
  ) {
    live.add(this);
    this.schedule(0);
  }

  update(u: ViewUpdate) {
    if (u.docChanged) {
      this.decorations = this.decorations.map(u.changes);
      this.words = this.words.map((w) => ({ ...w, from: u.changes.mapPos(w.from, 1), to: u.changes.mapPos(w.to, -1) })).filter((w) => w.to > w.from);
    }
    if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.schedule(350);
    else if (u.selectionSet || u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))) this.rebuild();
  }

  schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.check(), delay);
  }

  private async check() {
    if (!this.langs.length) return;
    const state = this.view.state;
    this.words = collect(state, regions(this.view, this.pathOf(state)));
    const missing = [...new Set(this.words.map((w) => w.word))].filter((w) => !cache.has(key(this.langs, w)));
    if (missing.length) {
      try {
        const unknown = new Set(await spell.check(missing, this.langs));
        for (const w of missing) cache.set(key(this.langs, w), unknown.has(w));
      } catch {
        return;
      }
      if (this.destroyed || this.view.state !== state) {
        if (!this.destroyed) this.schedule(200);
        return;
      }
    }
    this.view.dispatch({ effects: refresh.of(null) });
  }

  rebuild() {
    const head = this.view.hasFocus ? this.view.state.selection.main.head : -1;
    // Le mot en cours de frappe (curseur à sa fin) n'est pas signalé.
    this.flagged = this.words.filter((w) => cache.get(key(this.langs, w.word)) === true && !accepted(w.word) && head !== w.to);
    this.decorations = Decoration.set(this.flagged.map((w) => mark.range(w.from, w.to)));
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.timer);
    live.delete(this);
  }
}

function refreshAll() {
  for (const p of live) p.view.dispatch({ effects: refresh.of(null) });
}

/** Mot souligné à la position `pos`. */
export function flaggedAt(view: EditorView, pos: number): Word | null {
  for (const p of live) if (p.view === view) return p.flagged.find((w) => w.from <= pos && pos <= w.to) ?? null;
  return null;
}

let langsInUse: string[] = [];
export const suggestFor = (word: string) => spell.suggest(word, langsInUse);

export function replaceWord(view: EditorView, w: Word, text: string) {
  if (view.state.sliceDoc(w.from, w.to) !== w.word) return;
  view.dispatch({ changes: { from: w.from, to: w.to, insert: text }, selection: { anchor: w.from + text.length } });
  view.focus();
}

export function ignoreWord(word: string) {
  ignored.add(word);
  refreshAll();
}

const dictionaryPath = (root: string) => `${root}/.atlas/dictionary.txt`;

/** Ajoute le mot au dictionnaire du projet (.atlas/dictionary.txt, créé au besoin). */
export async function addToProjectDictionary(word: string) {
  projectWords.add(word.toLowerCase());
  refreshAll();
  const root = projectRoot;
  if (!root) return;
  const path = dictionaryPath(root);
  const current = await fs.readFile(path).catch(() => null);
  if (current === null) await fs.createDir(root, ".atlas").catch(() => {});
  await fs.writeFile(path, addToWordList(current ?? "", word));
}

/** Charge les mots du projet ouvert : .atlas/dictionary.txt, cspell.json, .cspell.json. */
export async function loadProjectWords(root: string | null) {
  projectRoot = root;
  const words = new Set<string>();
  if (root) {
    const read = (p: string) => fs.readFile(`${root}/${p}`).catch(() => "");
    // .lumen/ : dossier du projet du temps où l'application s'appelait Lumen.
    const [own, legacy, ...cspell] = await Promise.all([read(".atlas/dictionary.txt"), read(".lumen/dictionary.txt"), read("cspell.json"), read(".cspell.json"), read("cspell.config.json")]);
    for (const w of [...parseWordList(own), ...parseWordList(legacy)]) words.add(w.toLowerCase());
    for (const text of cspell) for (const w of cspellWords(text)) words.add(w.toLowerCase());
  }
  projectWords = words;
  refreshAll();
}

function tooltipDom(view: EditorView, w: Word): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-spell-tip";
  const title = dom.appendChild(document.createElement("div"));
  title.className = "cm-spell-title";
  title.textContent = t("« {mot} » : mot inconnu", { mot: w.word });
  const list = dom.appendChild(document.createElement("div"));
  list.className = "cm-spell-suggestions";
  list.textContent = t("Recherche de corrections…");
  void suggestFor(w.word)
    .then((items) => {
      list.textContent = items.length ? "" : t("Aucune correction proposée");
      for (const s of items) {
        const b = list.appendChild(document.createElement("button"));
        b.textContent = s;
        b.onclick = () => replaceWord(view, w, s);
      }
    })
    .catch(() => (list.textContent = ""));
  const actions = dom.appendChild(document.createElement("div"));
  actions.className = "cm-spell-actions";
  const add = actions.appendChild(document.createElement("button"));
  add.textContent = t("Ajouter au dictionnaire du projet");
  add.onclick = () => void addToProjectDictionary(w.word);
  const ignore = actions.appendChild(document.createElement("button"));
  ignore.textContent = t("Ignorer");
  ignore.onclick = () => ignoreWord(w.word);
  return dom;
}

/** Extension de l'éditeur ; `langs` vide : rien n'est vérifié. */
export function spellChecker(enabled: boolean, langs: string[], pathOf: (s: EditorState) => string | null): Extension {
  if (!enabled || !langs.length) return [];
  langsInUse = langs;
  return [
    ViewPlugin.define((view) => new SpellPlugin(view, langs, pathOf), { decorations: (p) => p.decorations }),
    hoverTooltip((view, pos) => {
      const w = flaggedAt(view, pos);
      return w && { pos: w.from, end: w.to, above: true, create: () => ({ dom: tooltipDom(view, w) }) };
    }),
  ];
}
