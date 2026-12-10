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
