// Grammaires TextMate des extensions. Le moteur (expressions Oniguruma traduites en
// RegExp JavaScript, sans WebAssembly) n'est chargé qu'à l'ouverture d'un fichier qui en a besoin.
import type { Extension } from "@codemirror/state";
import { scopeToTag } from "./extensionsLogic";
import { fs } from "./ipc";
import { parseJsonc } from "./settings";

interface GrammarFile {
  file: string;
  injectTo: string[];
}

let grammars = new Map<string, GrammarFile>();
let registry: Promise<import("@shikijs/vscode-textmate").Registry> | null = null;
const built = new Map<string, Promise<Extension>>();

/** Grammaires des extensions actives, par portée (`text.html.blade`). */
export function setGrammars(list: Array<GrammarFile & { scopeName: string }>) {
  grammars = new Map(list.map((g) => [g.scopeName, { file: g.file, injectTo: g.injectTo }]));
  registry = null;
  built.clear();
}

const within = (scope: string, target: string) => scope === target || scope.startsWith(target + ".");

function getRegistry() {
  registry ??= (async () => {
    const [{ Registry }, { createJavaScriptRegexEngine }] = await Promise.all([import("@shikijs/vscode-textmate"), import("@shikijs/engine-javascript")]);
    // Le registre lit les grammaires sans attendre : toutes sont lues d'avance, inclusions comprises.
    const raw = new Map<string, any>();
    await Promise.all(
      [...grammars].map(async ([scope, g]) => {
        try {
          raw.set(scope, parseJsonc(await fs.readFile(g.file)));
        } catch (e) {
          console.warn(`[textmate] grammaire ${g.file} illisible`, e);
        }
      }),
    );
    const engine = createJavaScriptRegexEngine({ forgiving: true });
    return new Registry({
      onigLib: { createOnigScanner: (patterns) => engine.createScanner(patterns), createOnigString: (text) => engine.createString(text) },
      loadGrammar: (scope) => raw.get(scope) ?? null,
      getInjections: (scope) => [...grammars].filter(([, g]) => g.injectTo.some((t) => within(scope, t))).map(([s]) => s),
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

async function build(scopeName: string, name: string): Promise<Extension> {
  const [reg, { StreamLanguage }, { INITIAL }] = await Promise.all([getRegistry(), import("@codemirror/language"), import("@shikijs/vscode-textmate")]);
  const grammar = await reg.loadGrammar(scopeName);
  if (!grammar) return [];
  return StreamLanguage.define<State>({
    name,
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

/** Langage CodeMirror coloré par la grammaire `scopeName`, construit une fois par portée. */
export function textmateLanguage(scopeName: string, name: string): Promise<Extension> {
  let p = built.get(scopeName);
  if (!p) {
    p = build(scopeName, name).catch((e) => {
      console.warn(`[textmate] ${scopeName}`, e);
      built.delete(scopeName);
      return [];
    });
    built.set(scopeName, p);
  }
  return p;
}
