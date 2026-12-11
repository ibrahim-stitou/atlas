// Prise en charge de `.editorconfig` (https://editorconfig.org) : analyse des fichiers, motifs de
// sections et cascade du dossier du fichier jusqu'au premier `root = true`.

export interface EditorConfigProps {
  indent_style?: "space" | "tab";
  /** Taille d'un niveau d'indentation ; `tab` : celle de `tab_width`. */
  indent_size?: number | "tab";
  tab_width?: number;
  end_of_line?: "lf" | "crlf" | "cr";
  trim_trailing_whitespace?: boolean;
  insert_final_newline?: boolean;
  charset?: string;
}

export interface EditorConfigFile {
  root: boolean;
  sections: { glob: string; props: Record<string, string> }[];
}

/** Analyse un fichier `.editorconfig` (format INI, commentaires `#` et `;`). */
export function parseEditorConfig(text: string): EditorConfigFile {
  const file: EditorConfigFile = { root: false, sections: [] };
  let current: Record<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const section = /^\[(.*)\]$/.exec(line);
    if (section) {
      current = {};
      file.sections.push({ glob: section[1], props: current });
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const value = line.slice(eq + 1).trim();
    if (current) current[key] = value;
    else if (key === "root") file.root = value.toLowerCase() === "true";
  }
  return file;
}

/** Motif EditorConfig vers expression régulière ; les plages `{a..b}` sont vérifiées à part. */
function globSource(glob: string, ranges: [number, number][]): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "\\" && i + 1 < glob.length) out += escape(glob[++i]);
    else if (c === "*") {
      if (glob[i + 1] === "*") {
        out += ".*";
        i++;
      } else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 1);
      if (end < 0) out += "\\[";
      else {
        const body = glob.slice(i + 1, end);
        out += body.startsWith("!") ? `[^${body.slice(1).replace(/\\/g, "\\\\")}]` : `[${body.replace(/\\/g, "\\\\")}]`;
        i = end;
      }
    } else if (c === "{") {
      const end = matchingBrace(glob, i);
      if (end < 0) out += "\\{";
      else {
        const body = glob.slice(i + 1, end);
        const range = /^([+-]?\d+)\.\.([+-]?\d+)$/.exec(body);
        if (range) {
          ranges.push([Number(range[1]), Number(range[2])]);
          out += "([+-]?\\d+)";
        } else {
          const parts = splitTop(body);
          out += parts.length > 1 ? `(?:${parts.map((p) => globSource(p, ranges)).join("|")})` : `\\{${globSource(body, ranges)}\\}`;
        }
        i = end;
      }
    } else out += escape(c);
  }
  return out;
}

const escape = (c: string) => c.replace(/[.+^$()|[\]{}\\/*?]/g, "\\$&");

function matchingBrace(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/** Découpe `a,{b,c},d` sur les virgules de premier niveau. */
function splitTop(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "{") depth++;
    else if (s[i] === "}") depth--;
    else if (s[i] === "," && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

/** Vrai si `rel` (chemin relatif au dossier du `.editorconfig`, séparateurs `/`) correspond au motif. */
export function matchesGlob(glob: string, rel: string): boolean {
  const ranges: [number, number][] = [];
  let source = globSource(glob.startsWith("/") ? glob.slice(1) : glob, ranges);
  // Sans « / », le motif vaut pour un fichier de n'importe quel sous-dossier.
  source = glob.includes("/") ? `^${source}$` : `^(?:.*/)?${source}$`;
  const m = new RegExp(source).exec(rel);
  if (!m) return false;
  const numbers = m.slice(1).filter((x) => x !== undefined && /^[+-]?\d+$/.test(x));
  return ranges.every(([lo, hi], k) => {
    const n = Number(numbers[k]);
    return n >= Math.min(lo, hi) && n <= Math.max(lo, hi);
  });
}

/**
 * Propriétés d'un fichier. `configs` : les `.editorconfig` trouvés en remontant depuis le dossier du
 * fichier, du plus proche au plus lointain, avec leur dossier. La remontée s'arrête au premier `root`.
 */
export function resolveEditorConfig(configs: { dir: string; file: EditorConfigFile }[], path: string): EditorConfigProps {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const target = norm(path);
  const chain: typeof configs = [];
  for (const c of configs) {
    chain.push(c);
    if (c.file.root) break;
  }
  const raw: Record<string, string> = {};
  // Du plus lointain au plus proche : le plus proche l'emporte, et dans un fichier la dernière section.
  for (const { dir, file } of chain.reverse()) {
    const base = norm(dir);
    if (!target.toLowerCase().startsWith(`${base.toLowerCase()}/`)) continue;
    const rel = target.slice(base.length + 1);
    for (const s of file.sections) if (matchesGlob(s.glob, rel)) Object.assign(raw, s.props);
  }
  return toProps(raw);
}

function toProps(raw: Record<string, string>): EditorConfigProps {
  const props: EditorConfigProps = {};
  const v = (k: string) => {
    const x = raw[k]?.toLowerCase();
    return x === undefined || x === "unset" ? undefined : x;
  };
  const int = (x: string | undefined) => (x && /^\d+$/.test(x) && Number(x) > 0 && Number(x) <= 16 ? Number(x) : undefined);
  const bool = (x: string | undefined) => (x === "true" ? true : x === "false" ? false : undefined);
  const style = v("indent_style");
  if (style === "space" || style === "tab") props.indent_style = style;
  const size = v("indent_size");
  props.indent_size = size === "tab" ? "tab" : int(size);
  props.tab_width = int(v("tab_width"));
  const eol = v("end_of_line");
  if (eol === "lf" || eol === "crlf" || eol === "cr") props.end_of_line = eol;
  props.trim_trailing_whitespace = bool(v("trim_trailing_whitespace"));
  props.insert_final_newline = bool(v("insert_final_newline"));
  props.charset = v("charset");
  for (const k of Object.keys(props) as (keyof EditorConfigProps)[]) if (props[k] === undefined) delete props[k];
  return props;
}

/** Indentation effective : largeur d'une tabulation et unité d'indentation. */
export function indentationOf(props: EditorConfigProps, defaultSize: number): { tabSize: number; unit: string; label: string } {
  const sizeNum = typeof props.indent_size === "number" ? props.indent_size : undefined;
  const tabSize = props.tab_width ?? sizeNum ?? defaultSize;
  const width = props.indent_size === "tab" ? tabSize : (sizeNum ?? tabSize);
  if (props.indent_style === "tab") return { tabSize, unit: "\t", label: `Tabulations : ${tabSize}` };
  return { tabSize, unit: " ".repeat(width), label: `Espaces : ${width}` };
}

/** Dossiers où chercher un `.editorconfig`, du dossier du fichier jusqu'à `stop` inclus. */
export function configDirs(path: string, stop: string | null): string[] {
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]/);
  parts.pop();
  const dirs: string[] = [];
  const stopKey = stop?.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase();
  while (parts.length) {
    const dir = parts.join(sep) || sep;
    dirs.push(dir);
    if (stopKey && dir.replace(/\\/g, "/").toLowerCase() === stopKey) break;
    parts.pop();
  }
  return dirs;
}
