// Complétion des chemins relatifs dans les chaînes (`"./`, `'../docs/`), dans tous les langages.
// Les imports JavaScript/TypeScript sont laissés au serveur de langage, qui les complète déjà.
import { type CompletionContext, type CompletionResult, startCompletion } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { pathQuery } from "./completionLogic";
import { fs } from "./ipc";
import { extensionOf } from "./languages";
import { docPath, editorHooks } from "./workspace";

const SCRIPT = new Set(["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"]);

async function pathSource(ctx: CompletionContext): Promise<CompletionResult | null> {
  const path = ctx.state.facet(docPath);
  if (!path) return null;
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = line.text.slice(0, ctx.pos - line.from);
  const query = pathQuery(before);
  if (!query) return null;
  if (SCRIPT.has(extensionOf(path)) && /\b(from|import|require)\b/.test(before)) return null;
  const sep = path.includes("\\") ? "\\" : "/";
  const base = path.slice(0, path.lastIndexOf(sep));
  const entries = await fs.listDir(base + sep + query.dir.replaceAll("/", sep)).catch(() => null);
  if (!entries || ctx.aborted) return null;
  return {
    from: ctx.pos - query.partial.length,
    options: entries
      .filter((e) => !e.name.startsWith(".") || query.partial.startsWith("."))
      .map((e) => ({
        label: e.isDir ? e.name + "/" : e.name,
        type: e.isDir ? "namespace" : "text",
        boost: e.isDir ? 1 : 0,
        // Un dossier choisi rouvre aussitôt la liste de son contenu.
        apply: e.isDir
          ? (view, _c, from, to) => {
              view.dispatch({ changes: { from, to, insert: e.name + "/" }, selection: { anchor: from + e.name.length + 1 } });
              startCompletion(view);
            }
          : e.name,
      })),
    validFor: /^[^"'`\s/]*$/,
  };
}

editorHooks.extensions.push(EditorState.languageData.of(() => [{ autocomplete: pathSource }]));
