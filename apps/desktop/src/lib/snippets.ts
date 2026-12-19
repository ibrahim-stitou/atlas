// Snippets utilisateur : `snippets/<langage>.json` et `snippets/global.json` à côté de
// settings.json, au format VS Code. Proposés dans la complétion, développés avec leurs champs.
import { type Completion, type CompletionContext, type CompletionResult, snippet } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { lspSnippetToCodeMirror, parseSnippets, SNIPPET_LANGUAGES, type UserSnippet } from "./completionLogic";
import { fs } from "./ipc";
import { extensionOf, languageExtension } from "./languages";
import { norm } from "./paths";
import { parseJsonc } from "./settings";
import { docPath, editorHooks, openFile, setError } from "./workspace";

/** Snippets apportés par les extensions, et langages qu'elles déclarent (extension de fichier → identifiant). */
let extensionSnippets: Array<{ language: string; file: string }> = [];
let extensionLanguageIds: Record<string, string> = {};
export function setExtensionSnippets(snippets: typeof extensionSnippets, languageIds: Record<string, string>) {
  extensionSnippets = snippets;
  extensionLanguageIds = languageIds;
  cache.clear();
}

/** Fichiers lus récemment : relus après quelques secondes (modifiés hors d'Atlas, créés depuis). */
const cache = new Map<string, { at: number; snippets: Promise<UserSnippet[]> }>();
const CACHE_MS = 5000;

async function snippetsDir(): Promise<string> {
  const settings = await fs.settingsPath();
  return settings.replace(/[\\/][^\\/]*$/, "") + (settings.includes("\\") ? "\\" : "/") + "snippets";
}

const sep = (dir: string) => (dir.includes("\\") ? "\\" : "/");

function load(file: string): Promise<UserSnippet[]> {
  const entry = cache.get(file);
  if (entry && Date.now() - entry.at < CACHE_MS) return entry.snippets;
  const snippets = fs.readFile(file).then(
    (text) => parseSnippets(parseJsonc(text)),
    () => [],
  );
  cache.set(file, { at: Date.now(), snippets });
  return snippets;
}

/** Fichier de snippets du langage de `path` (null si le langage n'en a pas). */
export async function snippetFile(path: string): Promise<string | null> {
  const id = SNIPPET_LANGUAGES[extensionOf(path)];
  if (!id) return null;
  const dir = await snippetsDir();
  return dir + sep(dir) + id + ".json";
}

async function snippetSource(ctx: CompletionContext): Promise<CompletionResult | null> {
  const word = ctx.matchBefore(/[\w$-]+/);
  if (!ctx.explicit && (!word || word.from === word.to)) return null;
  const path = ctx.state.facet(docPath);
  if (!path) return null;
  const dir = await snippetsDir().catch(() => null);
  if (!dir) return null;
  const files = [dir + sep(dir) + "global.json"];
  const own = await snippetFile(path);
  if (own) files.push(own);
  const ext = languageExtension(path, Object.keys(extensionLanguageIds).filter((e) => e.includes(".")));
  const language = SNIPPET_LANGUAGES[ext] ?? extensionLanguageIds[ext];
  for (const s of extensionSnippets) if (s.language === language) files.push(s.file);
  const all = (await Promise.all(files.map(load))).flat();
  if (!all.length || ctx.aborted) return null;
  return {
    from: word?.from ?? ctx.pos,
    options: all.map(
      (s): Completion => ({
        label: s.prefix,
        detail: s.name === s.prefix ? "snippet" : s.name,
        info: s.description ?? s.body,
        type: "snippet",
        boost: 5,
        apply: snippet(lspSnippetToCodeMirror(s.body)),
      }),
    ),
    validFor: /^[\w$-]*$/,
  };
}

editorHooks.extensions.push(EditorState.languageData.of(() => [{ autocomplete: snippetSource }]));

// Un fichier de snippets enregistré est relu à la prochaine complétion.
editorHooks.saved.push((path) => {
  for (const file of cache.keys()) if (norm(file) === norm(path)) cache.delete(file);
});

const TEMPLATE = `{
  // Snippets au format VS Code. Tapez le préfixe, choisissez-le dans la liste :
  // $1, $2… sont les champs parcourus avec Tab, \${1:défaut} a une valeur par défaut, $0 la fin.
  // "Afficher": {
  //   "prefix": "log",
  //   "body": ["console.log($1);", "$0"],
  //   "description": "Affiche une valeur"
  // }
}
`;

/** Ouvre (en le créant au besoin) le fichier de snippets du langage du fichier actif. */
export async function openSnippets(path: string | null) {
  try {
    const dir = await snippetsDir();
    const file = (path && (await snippetFile(path))) ?? dir + sep(dir) + "global.json";
    await fs.createDir(dir.replace(/[\\/][^\\/]*$/, ""), "snippets").catch(() => {});
    const exists = await fs.readFile(file).then(
      () => true,
      () => false,
    );
    if (!exists) await fs.writeFile(file, TEMPLATE);
    await openFile(file);
  } catch (e) {
    setError(`Snippets : ${e}`);
  }
}
