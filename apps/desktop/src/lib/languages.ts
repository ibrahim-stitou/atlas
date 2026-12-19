// Chargement des langages CodeMirror à la demande : un langage n'est téléchargé
// et gardé en mémoire que lorsqu'un fichier de ce type est ouvert.
import { type Extension, Prec } from "@codemirror/state";
import type { LanguageData } from "./extensionsLogic";
import { textmateLanguage } from "./textmate";

type Loader = () => Promise<Extension>;

const loaders: Record<string, { name: string; load: Loader }> = {};

function register(exts: string[], name: string, load: Loader) {
  for (const ext of exts) loaders[ext] = { name, load };
}

/**
 * Emmet : l'abréviation tapée (`ul>li*3`, `m10`) est soulignée avec un aperçu, Tab la développe.
 * En JSX, Emmet ne s'active qu'après « < » pour ne pas gêner le code.
 */
async function emmet(syntax: string): Promise<Extension> {
  const { abbreviationTracker } = await import("@emmetio/codemirror6-plugin");
  // Priorité haute : Tab doit développer l'abréviation avant l'indentation de l'éditeur.
  return Prec.high(abbreviationTracker({ syntax: syntax as never }));
}

register(["js", "mjs", "cjs"], "JavaScript", async () => (await import("@codemirror/lang-javascript")).javascript());
register(["jsx"], "JavaScript JSX", async () => [
  (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  await emmet("jsx"),
]);
register(["ts", "mts", "cts"], "TypeScript", async () =>
  (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
);
register(["tsx"], "TypeScript JSX", async () => [
  (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true }),
  await emmet("tsx"),
]);
register(["rs"], "Rust", async () => (await import("@codemirror/lang-rust")).rust());
register(["py", "pyw"], "Python", async () => (await import("@codemirror/lang-python")).python());
register(["html", "htm", "vue", "svelte"], "HTML", async () => [
  (await import("@codemirror/lang-html")).html(),
  await emmet("html"),
  (await import("./linkedTags")).linkedTagRename,
]);
register(["css"], "CSS", async () => [(await import("@codemirror/lang-css")).css(), await emmet("css")]);
register(["scss"], "CSS", async () => [(await import("@codemirror/lang-css")).css(), await emmet("scss")]);
register(["less"], "CSS", async () => [(await import("@codemirror/lang-css")).css(), await emmet("less")]);
register(["json", "jsonc"], "JSON", async () => (await import("@codemirror/lang-json")).json());
register(["md", "markdown"], "Markdown", async () => (await import("@codemirror/lang-markdown")).markdown());
/** Ancien mode CodeMirror 5 (coloration seule, sans arbre syntaxique complet). */
async function legacy(load: () => Promise<Parameters<typeof import("@codemirror/language").StreamLanguage.define>[0]>): Promise<Extension> {
  const { StreamLanguage } = await import("@codemirror/language");
  return StreamLanguage.define(await load());
}

// Écosystème Java : sources, descripteurs Maven et Jakarta EE, configuration Spring, builds Gradle.
register(["java"], "Java", async () => (await import("@codemirror/lang-java")).java());
register(["xml", "xsd", "xsl", "xslt", "wsdl", "tld", "xhtml", "fxml", "svg"], "XML", async () => (await import("@codemirror/lang-xml")).xml());
register(["yml", "yaml"], "YAML", async () => (await import("@codemirror/lang-yaml")).yaml());
register(["properties"], "Properties", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/properties")).properties));
register(["gradle", "groovy"], "Groovy", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/groovy")).groovy));
register(["kt", "kts"], "Kotlin", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).kotlin));
register(["scala"], "Scala", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).scala));
register(["jsp", "jspf", "tag"], "JSP", async () => [(await import("@codemirror/lang-html")).html(), await emmet("html")]);

register(["php"], "PHP", async () => [(await import("@codemirror/lang-php")).php(), (await import("./linkedTags")).linkedTagRename]);

/** Langages des extensions : remplacés en bloc à chaque rechargement, sans masquer un langage intégré. */
let fromExtensions: Record<string, { name: string; load: Loader }> = {};

/** Doubles extensions des extensions (`blade.php`), de la plus longue à la plus courte. */
let dotted: string[] = [];

/**
 * `languages` : extension de fichier → nom affiché, et coloration : celle d'un langage intégré désigné par
 * une de ses extensions (`grammar`), sinon la grammaire TextMate de l'extension (`textmate`, sa portée).
 */
export function setExtensionLanguages(languages: Array<{ extensions: string[]; name: string; grammar?: string; textmate?: string; data?: LanguageData }>) {
  const next: typeof fromExtensions = {};
  for (const l of languages) {
    const borrowed = l.grammar ? loaders[l.grammar]?.load : undefined;
    const scope = l.textmate;
    const load: Loader = borrowed ?? (scope ? () => textmateLanguage(scope, l.name, l.data) : async () => []);
    for (const ext of l.extensions) if (!loaders[ext]) next[ext] = { name: l.name, load };
  }
  fromExtensions = next;
  dotted = Object.keys(next)
    .filter((e) => e.includes("."))
    .sort((a, b) => b.length - a.length);
}

/** Extension de fichier qui désigne le langage : une double extension connue (`blade.php`), sinon la dernière. */
export function languageExtension(path: string, known: readonly string[] = dotted): string {
  const base = (path.split(/[\\/]/).pop() ?? "").toLowerCase();
  return known.find((e) => base.endsWith("." + e) && base.length > e.length + 1) ?? extensionOf(path);
}

const entryFor = (path: string) => {
  const ext = languageExtension(path);
  return loaders[ext] ?? fromExtensions[ext];
};

export function extensionOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function languageName(path: string): string {
  return entryFor(path)?.name ?? "Texte brut";
}

export async function loadLanguage(path: string): Promise<Extension | null> {
  const entry = entryFor(path);
  return entry ? entry.load() : null;
}
