// Chargement des langages CodeMirror à la demande : un langage n'est téléchargé
// et gardé en mémoire que lorsqu'un fichier de ce type est ouvert.
import type { Extension } from "@codemirror/state";

type Loader = () => Promise<Extension>;

const loaders: Record<string, { name: string; load: Loader }> = {};

function register(exts: string[], name: string, load: Loader) {
  for (const ext of exts) loaders[ext] = { name, load };
}

register(["js", "mjs", "cjs"], "JavaScript", async () => (await import("@codemirror/lang-javascript")).javascript());
register(["jsx"], "JavaScript JSX", async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }));
register(["ts", "mts", "cts"], "TypeScript", async () =>
  (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
);
register(["tsx"], "TypeScript JSX", async () =>
  (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true }),
);
register(["rs"], "Rust", async () => (await import("@codemirror/lang-rust")).rust());
register(["py", "pyw"], "Python", async () => (await import("@codemirror/lang-python")).python());
register(["html", "htm", "vue", "svelte"], "HTML", async () => (await import("@codemirror/lang-html")).html());
register(["css", "scss", "less"], "CSS", async () => (await import("@codemirror/lang-css")).css());
register(["json", "jsonc"], "JSON", async () => (await import("@codemirror/lang-json")).json());
register(["md", "markdown"], "Markdown", async () => (await import("@codemirror/lang-markdown")).markdown());
register(["php"], "PHP", async () => (await import("@codemirror/lang-php")).php());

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
