// Chargement des langages CodeMirror à la demande : un langage n'est téléchargé
// et gardé en mémoire que lorsqu'un fichier de ce type est ouvert.
import { type Extension, Prec } from "@codemirror/state";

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
register(["php"], "PHP", async () => [(await import("@codemirror/lang-php")).php(), (await import("./linkedTags")).linkedTagRename]);

export function extensionOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function languageName(path: string): string {
  return loaders[extensionOf(path)]?.name ?? "Texte brut";
}

export async function loadLanguage(path: string): Promise<Extension | null> {
  const entry = loaders[extensionOf(path)];
  return entry ? entry.load() : null;
}
