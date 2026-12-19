// Logique pure de la complétion (sans DOM) : testée dans logic.test.ts.

const escapeBraces = (s: string) => s.replace(/[{}]/g, (c) => `\\${c}`);

/**
 * Convertit un snippet LSP (`$1`, `${1:défaut}`, `${1|a,b|}`, `$0`, variables) en modèle
 * `snippet()` de CodeMirror : accolades littérales échappées, champs `${n}` / `${n:défaut}`.
 * CodeMirror n'accepte ni accolade ni retour à la ligne dans un défaut numéroté : ces
 * défauts deviennent du texte simple.
 */
export function lspSnippetToCodeMirror(src: string): string {
  let i = 0;
  const parse = (inside: boolean): { cm: string; plain: string } => {
    let cm = "";
    let plain = "";
    const text = (s: string) => {
      cm += escapeBraces(s);
      plain += s;
    };
    while (i < src.length) {
      const c = src[i];
      if (inside && c === "}") break;
      if (c === "\\" && i + 1 < src.length && "$}\\".includes(src[i + 1])) {
        text(src[i + 1]);
        i += 2;
        continue;
      }
      if (c === "$") {
        const rest = src.slice(i);
        const tab = /^\$(\d+)/.exec(rest);
        if (tab) {
          cm += `\${${tab[1]}}`;
          i += tab[0].length;
          continue;
        }
        const variable = /^\$[A-Za-z_]\w*/.exec(rest);
        if (variable) {
          i += variable[0].length; // variables (TM_FILENAME…) : non prises en charge, vides
          continue;
        }
        const open = /^\$\{(?:(\d+)|([A-Za-z_]\w*))/.exec(rest);
        if (open) {
          const num = open[1];
          const start = i;
          i += open[0].length;
          if (src[i] === "}") {
            i++;
            if (num) cm += `\${${num}}`;
            continue;
          }
          if (src[i] === ":") {
            i++;
            const inner = parse(true);
            i++; // « } »
            if (!num) {
              cm += inner.cm;
              plain += inner.plain;
            } else if (!inner.plain) {
              cm += `\${${num}}`;
            } else if (/[{}\n]/.test(inner.plain)) {
              text(inner.plain);
            } else {
              cm += `\${${num}:${inner.plain}}`;
              plain += inner.plain;
            }
            continue;
          }
          if (src[i] === "|" && num) {
            const end = src.indexOf("|}", i);
            if (end > 0) {
              const first = src.slice(i + 1, end).split(/(?<!\\),/)[0].replace(/\\(.)/g, "$1");
              i = end + 2;
              if (/[{}\n]/.test(first)) text(first);
              else {
                cm += first ? `\${${num}:${first}}` : `\${${num}}`;
                plain += first;
              }
              continue;
            }
          }
          i = start; // construction invalide : texte littéral
        }
      }
      text(c);
      i++;
    }
    return { cm, plain };
  };
  return parse(false).cm;
}

// ── Snippets utilisateur (format VS Code) ───────────────────────────────────

export interface UserSnippet {
  name: string;
  prefix: string;
  /** Corps au format snippet LSP/VS Code (`$1`, `${2:défaut}`). */
  body: string;
  description?: string;
}

/** Identifiant de langage VS Code par extension : nom du fichier `snippets/<id>.json`. */
export const SNIPPET_LANGUAGES: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescriptreact",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascriptreact",
  py: "python", php: "php", rs: "rust", go: "go", html: "html", htm: "html", vue: "vue",
  svelte: "svelte", css: "css", scss: "scss", less: "less", json: "json", jsonc: "jsonc",
  md: "markdown", sql: "sql", sh: "shellscript", yml: "yaml", yaml: "yaml", xml: "xml",
  java: "java", kt: "kotlin", kts: "kotlin", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", rb: "ruby",
};

/** `{ "Nom": { prefix, body, description } }` ; `prefix` et `body` peuvent être des tableaux. */
export function parseSnippets(raw: unknown): UserSnippet[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const out: UserSnippet[] = [];
  for (const [name, value] of Object.entries(raw as Record<string, any>)) {
    if (!value || typeof value !== "object") continue;
    const body = Array.isArray(value.body) ? value.body.join("\n") : value.body;
    if (typeof body !== "string") continue;
    const prefixes = (Array.isArray(value.prefix) ? value.prefix : [value.prefix ?? name]).filter(
      (p: unknown): p is string => typeof p === "string" && p.length > 0,
    );
    const description = typeof value.description === "string" ? value.description : undefined;
    for (const prefix of prefixes) out.push({ name, prefix, body, description });
  }
  return out;
}

// ── Chemins de fichiers dans les chaînes ────────────────────────────────────

/**
 * Chemin relatif en cours de saisie dans une chaîne (`"./src/co`) : dossier tapé (`./src/`)
 * et début du nom (`co`). Seuls les chemins commençant par `./` ou `../` sont complétés.
 */
export function pathQuery(before: string): { dir: string; partial: string } | null {
  const m = /["'`]((?:\.\.?\/)+(?:[^"'`\s/]+\/)*)([^"'`\s/]*)$/.exec(before);
  return m ? { dir: m[1], partial: m[2] } : null;
}
