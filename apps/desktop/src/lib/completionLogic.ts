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
