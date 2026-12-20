// Logique pure de l'intégration Claude (sans DOM ni IPC) : testée dans logic.test.ts.
import { normalizeEol } from "./text";

export interface EditInput {
  old_string?: string;
  new_string?: string;
  replace_all?: boolean;
}

/** Applique un remplacement de l'outil Edit de Claude Code (première occurrence, ou toutes). */
export function applyEdit(text: string, edit: EditInput): string {
  const from = normalizeEol(edit.old_string ?? "");
  const to = normalizeEol(edit.new_string ?? "");
  if (!from) return text === "" ? to : text;
  if (edit.replace_all) return text.split(from).join(to);
  const i = text.indexOf(from);
  return i < 0 ? text : text.slice(0, i) + to + text.slice(i + from.length);
}

/** Texte qu'aurait le fichier si l'outil d'écriture était autorisé, ou null si inconnu. */
export function proposedAfter(tool: string, input: Record<string, any>, before: string | null): string | null {
  const base = before ?? "";
  switch (tool) {
    case "Write":
      return normalizeEol(String(input.content ?? ""));
    case "Edit":
      return applyEdit(base, input);
    case "MultiEdit":
      return (Array.isArray(input.edits) ? input.edits : []).reduce((t: string, e: EditInput) => applyEdit(t, e), base);
    default:
      return null;
  }
}

export const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** Fichier visé par un outil d'écriture, ou null. */
export function editTarget(tool: string, input: Record<string, any>): string | null {
  if (!EDIT_TOOLS.has(tool)) return null;
  const p = input.file_path ?? input.notebook_path;
  return typeof p === "string" && p ? p : null;
}

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

/** Taille du contexte après un message de l'assistant : tout ce qui a été lu, plus la réponse. */
export function contextTokens(u: Usage): number {
  return (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
}

/** 1234 → « 1,2 k », 56789 → « 57 k ». */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k < 10 ? k.toFixed(1).replace(".", ",") : Math.round(k)} k`;
}

const fence = (text: string) => {
  // Une clôture plus longue que tout bloc ``` contenu dans le texte.
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  return "`".repeat(longest + 1);
};

/** Début de demande sur une sélection : l'utilisateur complète la question. */
export function selectionPrompt(rel: string, startLine: number, endLine: number, lang: string, text: string): string {
  const lines = startLine === endLine ? `ligne ${startLine}` : `lignes ${startLine}-${endLine}`;
  const f = fence(text);
  return `Dans \`${rel}\` (${lines}) :\n${f}${lang}\n${text}\n${f}\n\n`;
}

/** Demande de correction d'un diagnostic, envoyée telle quelle. */
export function diagnosticPrompt(rel: string, line: number, message: string, source?: string): string {
  const from = source ? ` (${source})` : "";
  return `Corrige ce problème signalé dans \`${rel}\` à la ligne ${line}${from} :\n${message}\n\nModifie le fichier directement, sans changer le reste du comportement.`;
}

/** Symbole visé par un code lens ; lignes comptées depuis 1. */
export interface LensCode {
  rel: string;
  name: string;
  /** Genre de symbole (« fonction », « méthode », « classe », « constructeur »), ou vide. */
  kind: string;
  startLine: number;
  endLine: number;
  lang: string;
  text: string;
}

/** « la fonction `f` » / « de la fonction `f` » ; « le constructeur » / « du constructeur ». */
function symbolLabel(c: LensCode, of = false): string {
  const name = `\`${c.name}\``;
  if (!c.kind) return of ? `de ${name}` : name;
  if (c.kind === "constructeur") return `${of ? "du" : "le"} constructeur ${name}`;
  return `${of ? "de la" : "la"} ${c.kind} ${name}`;
}

export const codeOf = (c: LensCode) => selectionPrompt(c.rel, c.startLine, c.endLine, c.lang, c.text).trimEnd();

/** « Expliquer ce code » (code lens) : envoyé tel quel. */
export function explainPrompt(c: LensCode): string {
  return (
    `Explique ${symbolLabel(c)} : son rôle, ses entrées et sorties, les effets de bord et les cas particuliers. ` +
    `Sois concis et ne modifie aucun fichier.\n\n${codeOf(c)}`
  );
}

/** « Écrire les tests » (code lens) : Claude suit les conventions de test du projet. */
export function testsPrompt(c: LensCode): string {
  return (
    `Écris les tests ${symbolLabel(c, true)}. ` +
    "Repère d'abord le framework et les conventions de test déjà utilisés dans le projet, puis crée ou complète le fichier de test adapté : " +
    "cas nominaux, limites et erreurs. Ne modifie pas le code testé ; lance les tests si c'est possible." +
    `\n\n${codeOf(c)}`
  );
}

// ── Mentions du panneau (@fichier, @sélection, @problèmes, @terminal) ──────────

export type Mention =
  | { kind: "selection" | "problems" | "terminal" | "changes" }
  | { kind: "file"; path: string }
  /** Fournisseur de contexte d'une extension : `@nom` ou `@nom:argument`. */
  | { kind: "provider"; name: string; query: string };

/** Mentions spéciales proposées dans la liste, avec leurs variantes acceptées à l'envoi. */
export const SPECIAL_MENTIONS = [
  { name: "sélection", kind: "selection", detail: "Code sélectionné dans l'éditeur", aliases: ["selection"] },
  { name: "problèmes", kind: "problems", detail: "Erreurs et avertissements du projet", aliases: ["problemes", "problems"] },
  { name: "terminal", kind: "terminal", detail: "Dernières lignes du terminal actif", aliases: [] },
  { name: "changements", kind: "changes", detail: "Modifications non commitées (diff Git)", aliases: ["changes", "diff"] },
] as const;

const SPECIAL_BY_NAME = new Map<string, Mention["kind"]>(
  SPECIAL_MENTIONS.flatMap((m) => [m.name, ...m.aliases].map((n) => [n, m.kind] as const)),
);

/**
 * Mentions présentes dans le texte, sans doublon. Un `@` collé à un mot (adresse e-mail) n'en est pas une.
 * `providers` : noms des fournisseurs de contexte des extensions (en minuscules).
 */
export function findMentions(text: string, providers: ReadonlySet<string> = new Set()): Mention[] {
  const out: Mention[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/(^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    const raw = m[2] ?? m[3].replace(/[.,;:!?)\]]+$/, "");
    const kind = SPECIAL_BY_NAME.get(raw.toLowerCase());
    const colon = raw.indexOf(":");
    const provider = (colon < 0 ? raw : raw.slice(0, colon)).toLowerCase();
    const mention: Mention | null = kind
      ? ({ kind } as Mention)
      : providers.has(provider)
        ? { kind: "provider", name: provider, query: colon < 0 ? "" : raw.slice(colon + 1).trim() }
        : /[/.]/.test(raw) && !raw.endsWith("/")
          ? { kind: "file", path: raw }
          : null;
    const id =
      mention && (mention.kind === "file" ? `file:${mention.path}` : mention.kind === "provider" ? `provider:${mention.name}:${mention.query}` : mention.kind);
    if (mention && id && !seen.has(id)) {
      seen.add(id);
      out.push(mention);
    }
  }
  return out;
}

/** Mention en cours de saisie juste avant le curseur : position du `@` et texte tapé après. */
export function mentionQuery(before: string): { start: number; query: string } | null {
  const m = /(^|\s)@("?[^\s"]*)$/.exec(before);
  if (!m) return null;
  return { start: m.index + m[1].length, query: m[2].replace(/^"/, "") };
}

/** Commande `/` en cours de saisie : seulement en tout début de message, avant la première espace. */
export function slashQuery(before: string): { start: number; query: string } | null {
  const m = /^\/([^\s/]*)$/.exec(before);
  return m ? { start: 0, query: m[1] } : null;
}

export interface SlashCommand {
  name: string;
  description: string;
  argumentHint?: string;
}

/** Commandes dont le nom commence par la saisie, puis celles qui la contiennent (nom ou description). */
export function filterCommands(list: SlashCommand[], query: string, limit = 40): SlashCommand[] {
  const q = query.toLowerCase();
  const starts = list.filter((c) => c.name.toLowerCase().startsWith(q));
  const contains = q
    ? list.filter((c) => !starts.includes(c) && (c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)))
    : [];
  return [...starts, ...contains].slice(0, limit);
}

/** Texte inséré pour une mention choisie dans la liste (guillemets si le chemin a des espaces). */
export function mentionText(name: string): string {
  return /\s/.test(name) ? `@"${name}" ` : `@${name} `;
}

export interface ContextBlock {
  title: string;
  body: string;
  lang?: string;
}

const CONTEXT_MARK = "\n\n---\nContexte joint par Atlas :\n\n";

/** Message envoyé : le texte tapé suivi du contexte des mentions. */
export function withContext(text: string, blocks: ContextBlock[]): string {
  if (!blocks.length) return text;
  const parts = blocks.map((b) => {
    const f = fence(b.body);
    return `${b.title}\n${f}${b.lang ?? ""}\n${b.body}\n${f}`;
  });
  return `${text}${CONTEXT_MARK}${parts.join("\n\n")}`;
}

/** Texte tapé par l'utilisateur, sans le contexte joint (conversation reprise). */
export function typedText(message: string): string {
  const i = message.indexOf(CONTEXT_MARK);
  return i < 0 ? message : message.slice(0, i);
}

// ── Blocs de code des réponses ─────────────────────────────────────────────────

export type Segment = { kind: "text"; text: string } | { kind: "code"; lang: string; code: string; closed: boolean };

/** Découpe une réponse Markdown en texte et blocs de code (un bloc non fermé est en cours de réception). */
export function splitCodeBlocks(text: string): Segment[] {
  const out: Segment[] = [];
  const lines = text.split("\n");
  let buffer: string[] = [];
  let open: { marker: string; lang: string } | null = null;
  const flushText = () => {
    const t = buffer.join("\n");
    if (t.trim()) out.push({ kind: "text", text: t.replace(/^\n+|\n+$/g, "") });
    buffer = [];
  };
  for (const line of lines) {
    if (!open) {
      const m = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/.exec(line);
      if (m) {
        flushText();
        open = { marker: m[1], lang: m[2].toLowerCase() };
      } else buffer.push(line);
      continue;
    }
    const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
    if (close && close[1][0] === open.marker[0] && close[1].length >= open.marker.length) {
      out.push({ kind: "code", lang: open.lang, code: buffer.join("\n"), closed: true });
      buffer = [];
      open = null;
    } else buffer.push(line);
  }
  if (open) out.push({ kind: "code", lang: open.lang, code: buffer.join("\n"), closed: false });
  else flushText();
  return out;
}
