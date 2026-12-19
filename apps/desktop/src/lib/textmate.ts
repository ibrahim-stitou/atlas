// Grammaires TextMate des extensions. Le moteur (expressions Oniguruma traduites en
// RegExp JavaScript, sans WebAssembly) n'est chargé qu'à l'ouverture d'un fichier qui en a besoin.
import type { Extension } from "@codemirror/state";
import { includedScopes, type LanguageData, scopeToTag } from "./extensionsLogic";
import { fs } from "./ipc";
import { parseJsonc } from "./settings";

interface GrammarFile {
  file: string;
  injectTo: string[];
}

let grammars = new Map<string, GrammarFile>();
/** Grammaires lues, par portée : celles des extensions et les grammaires de base chargées pour elles. */
let raw = new Map<string, any>();
let registry: Promise<import("@shikijs/vscode-textmate").Registry> | null = null;
const built = new Map<string, Promise<Extension>>();

/** Grammaires des extensions actives, par portée (`text.html.blade`). */
export function setGrammars(list: Array<GrammarFile & { scopeName: string }>) {
  grammars = new Map(list.map((g) => [g.scopeName, { file: g.file, injectTo: g.injectTo }]));
  raw = new Map();
  registry = null;
  built.clear();
}

/**
 * Grammaires de base que VS Code fournit lui-même et que les extensions incluent (le HTML d'une
 * grammaire Blade, par exemple). Chaque module apporte aussi les grammaires qu'il inclut.
 */
const BASE: Record<string, () => Promise<{ default: any[] }>> = {
  "text.html.basic": () => import("@shikijs/langs/html"),
  "text.html.derivative": () => import("@shikijs/langs/html-derivative"),
  "source.css": () => import("@shikijs/langs/css"),
  "source.css.scss": () => import("@shikijs/langs/scss"),
  "source.js": () => import("@shikijs/langs/javascript"),
  "source.js.jsx": () => import("@shikijs/langs/jsx"),
  "source.ts": () => import("@shikijs/langs/typescript"),
  "source.tsx": () => import("@shikijs/langs/tsx"),
  "source.json": () => import("@shikijs/langs/json"),
  "source.sql": () => import("@shikijs/langs/sql"),
  "text.xml": () => import("@shikijs/langs/xml"),
  "source.php": () => import("@shikijs/langs/php"),
  "source.yaml": () => import("@shikijs/langs/yaml"),
  "source.shell": () => import("@shikijs/langs/shellscript"),
  "source.python": () => import("@shikijs/langs/python"),
  "source.java": () => import("@shikijs/langs/java"),
};

const within = (scope: string, target: string) => scope === target || scope.startsWith(target + ".");
const injectionsFor = (scope: string) => [...grammars].filter(([, g]) => g.injectTo.some((t) => within(scope, t))).map(([s]) => s);

/** Lit la grammaire `scope`, puis celles qu'elle inclut et celles qui s'y injectent. */
async function ensure(scope: string, seen: Set<string>): Promise<void> {
  if (seen.has(scope)) return;
  seen.add(scope);
  if (!raw.has(scope)) {
    const own = grammars.get(scope);
    try {
      if (own) raw.set(scope, parseJsonc(await fs.readFile(own.file)));
      else if (BASE[scope]) for (const g of (await BASE[scope]()).default) if (g?.scopeName && !raw.has(g.scopeName)) raw.set(g.scopeName, g);
    } catch (e) {
      console.warn(`[textmate] grammaire ${scope} illisible`, e);
    }
  }
  const g = raw.get(scope);
  await Promise.all([...(g ? includedScopes(g) : []), ...injectionsFor(scope)].map((s) => ensure(s, seen)));
}

function getRegistry() {
  registry ??= (async () => {
    const [{ Registry }, { createJavaScriptRegexEngine }] = await Promise.all([import("@shikijs/vscode-textmate"), import("@shikijs/engine-javascript")]);
    const engine = createJavaScriptRegexEngine({ forgiving: true });
    // Le registre lit les grammaires sans attendre : `ensure` les a lues avant.
    return new Registry({
      onigLib: { createOnigScanner: (patterns) => engine.createScanner(patterns), createOnigString: (text) => engine.createString(text) },
      loadGrammar: (scope) => raw.get(scope) ?? null,
      getInjections: injectionsFor,
    });
  })();
  return registry;
}

/** Au-delà, une ligne (souvent du code minifié) reste sans couleur. */
const MAX_LINE = 10_000;
/** Temps maximal de découpage d'une ligne, en millisecondes. */
const LINE_BUDGET = 50;

interface State {
  stack: import("@shikijs/vscode-textmate").StateStack;
  tokens: Array<{ end: number; tag: string | null }>;
  i: number;
}

async function build(scopeName: string, name: string, data: LanguageData): Promise<Extension> {
  const [reg, { StreamLanguage }, { INITIAL }] = await Promise.all([getRegistry(), import("@codemirror/language"), import("@shikijs/vscode-textmate")]);
  await ensure(scopeName, new Set());
  const grammar = await reg.loadGrammar(scopeName);
  if (!grammar) return [];
  return StreamLanguage.define<State>({
    name,
    languageData: data,
    startState: () => ({ stack: INITIAL, tokens: [], i: 0 }),
    copyState: (s) => ({ ...s }),
    blankLine: (s) => {
      s.stack = grammar.tokenizeLine("", s.stack, LINE_BUDGET).ruleStack;
    },
    token(stream, s) {
      if (stream.sol()) {
        const line = stream.string;
        if (line.length > MAX_LINE) {
          stream.skipToEnd();
          return null;
        }
        const r = grammar.tokenizeLine(line, s.stack, LINE_BUDGET);
        s.stack = r.ruleStack;
        s.tokens = r.tokens.map((t, k) => ({ end: r.tokens[k + 1]?.startIndex ?? line.length, tag: scopeToTag(t.scopes) }));
        s.i = 0;
      }
      while (s.i < s.tokens.length && s.tokens[s.i].end <= stream.pos) s.i++;
      const t = s.tokens[s.i++];
      if (!t) {
        stream.skipToEnd();
        return null;
      }
      stream.pos = t.end;
      return t.tag;
    },
  });
}

/** Langage CodeMirror coloré par la grammaire `scopeName`, avec les commentaires et paires de `data`. */
export function textmateLanguage(scopeName: string, name: string, data: LanguageData = {}): Promise<Extension> {
  const key = `${scopeName}\n${name}`;
  let p = built.get(key);
  if (!p) {
    p = build(scopeName, name, data).catch((e) => {
      console.warn(`[textmate] ${scopeName}`, e);
      built.delete(key);
      return [];
    });
    built.set(key, p);
  }
  return p;
}
