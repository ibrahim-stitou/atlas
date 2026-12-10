// Logique pure des fonctions IA de l'éditeur (texte fantôme, Ctrl+K) : quand proposer,
// quoi envoyer, comment nettoyer la réponse. Sans CodeMirror ni Tauri : testable.

/** Retire les clôtures Markdown qu'un modèle ajoute parfois malgré la consigne. */
export function stripFences(text: string): string {
  const m = /^\s*```[\w+#.-]*[^\S\n]*\n([\s\S]*?)\n?```\s*$/.exec(text);
  return m ? m[1] : text;
}

/** Taille du contexte envoyé (caractères) : assez pour comprendre, assez peu pour rester rapide. */
const BEFORE_CHARS = 4000;
const AFTER_CHARS = 1500;
const HEAD_LINES = 25;
const MAX_LINES = 12;

/** Ce qui suit le curseur sur sa ligne n'empêche pas de proposer : fermants, ponctuation. */
const CLOSING_ONLY = /^[\s)\]}>'"`;,]*$/;

/** Vrai si une suggestion a du sens à cette position (fin de ligne ou devant des fermants). */
export function canSuggestAt(lineBefore: string, lineAfter: string): boolean {
  // Colonne 0 d'une ligne vide : on attend l'indentation ou un premier caractère.
  if (lineBefore.length === 0 && !lineAfter.trim()) return false;
  return CLOSING_ONLY.test(lineAfter);
}

export interface CompletionContext {
  /** Chemin affiché (relatif au dossier ouvert si possible). */
  path: string;
  language: string;
  doc: string;
  cursor: number;
  /** Autres fichiers ouverts (noms), pour situer le projet. */
  openFiles?: string[];
}

/** Message envoyé au processus de complétion. */
export function completionPrompt(ctx: CompletionContext): string {
  let start = Math.max(0, ctx.cursor - BEFORE_CHARS);
  if (start > 0) start = ctx.doc.indexOf("\n", start) + 1 || start;
  let end = Math.min(ctx.doc.length, ctx.cursor + AFTER_CHARS);
  if (end < ctx.doc.length) end = Math.max(ctx.cursor, ctx.doc.lastIndexOf("\n", end));
  const before = ctx.doc.slice(start, ctx.cursor);
  const after = ctx.doc.slice(ctx.cursor, end);
  const parts = [`File: ${ctx.path}`, `Language: ${ctx.language}`];
  if (ctx.openFiles?.length) parts.push(`Other open files: ${ctx.openFiles.slice(0, 12).join(", ")}`);
  // Début du fichier (imports) quand la fenêtre ne le contient pas.
  if (start > 0) {
    const head = ctx.doc.split("\n", HEAD_LINES).join("\n");
    parts.push("Start of the file:", "```", head, "```", "...");
  }
  parts.push("Code around the cursor:", "```", `${before}<CURSOR>${after}`, "```");
  parts.push("Reply with only the text to insert at <CURSOR>.");
  return parts.join("\n");
}

/** Réponse qui parle au lieu de compléter (« I'm not going to… », « Here is… »). */
export function looksLikeProse(raw: string): boolean {
  return /^\s*(I'm |I am |I will |I'll |I can|I don't|I do not|Here is|Here's|There is nothing|There's nothing|Nothing |Sorry|The (code|function|cursor) )/.test(raw);
}

/**
 * Nettoie la réponse : clôtures Markdown, texte déjà présent avant ou après le curseur,
 * longueur. Renvoie null si rien d'utile ne reste.
 */
export function cleanCompletion(raw: string, before: string, after: string): string | null {
  if (raw.includes("<NONE>") || looksLikeProse(raw)) return null;
  let text = stripFences(raw).replace(/\r\n?/g, "\n").replace(/<CURSOR>/g, "");
  // Modèle qui recopie le début de la ligne courante (ou plus) : on retire ce qui existe déjà.
  const lineStart = before.slice(before.lastIndexOf("\n") + 1);
  const trimmedLine = lineStart.trimStart();
  if (trimmedLine.length >= 2 && text.trimStart().startsWith(trimmedLine)) {
    text = text.trimStart().slice(trimmedLine.length);
  } else {
    for (let k = Math.min(text.length, 200); k >= 3; k--) {
      const head = text.slice(0, k);
      if (/\S/.test(head) && before.endsWith(head)) {
        text = text.slice(k);
        break;
      }
    }
  }
  // Fin de la réponse déjà présente après le curseur (accolade fermante, parenthèse…).
  const afterTrim = after.replace(/^[^\S\n]+/, "");
  for (let k = Math.min(text.length, afterTrim.length, 200); k >= 1; k--) {
    const tail = text.slice(text.length - k);
    if (/\S/.test(tail) && afterTrim.startsWith(tail.trimStart()) && tail.trimStart().length > 0) {
      text = text.slice(0, text.length - k);
      break;
    }
  }
  text = text.replace(/\s+$/, "");
  if (!text.trim()) return null;
  const lines = text.split("\n");
  if (lines.length > MAX_LINES) text = lines.slice(0, MAX_LINES).join("\n");
  return text;
}

/** Partie acceptée par Ctrl+→ : espaces éventuels puis un mot (ou une ponctuation). */
export function nextWord(text: string): string {
  const m = /^(\s*[\w$]+|\s*[^\w\s]+|\s+)/.exec(text);
  return m ? m[0] : text;
}

export interface EditContext {
  path: string;
  language: string;
  doc: string;
  from: number;
  to: number;
  instruction: string;
}

/** Message de réécriture (Ctrl+K) : la sélection balisée dans son contexte. */
export function editPrompt(ctx: EditContext): string {
  let start = Math.max(0, ctx.from - 3000);
  if (start > 0) start = ctx.doc.indexOf("\n", start) + 1 || start;
  const end = Math.min(ctx.doc.length, ctx.to + 1500);
  return [
    `File: ${ctx.path}`,
    `Language: ${ctx.language}`,
    `Instruction: ${ctx.instruction}`,
    "Code (only the part between the markers may change):",
    "```",
    `${ctx.doc.slice(start, ctx.from)}<SELECTION>${ctx.doc.slice(ctx.from, ctx.to)}</SELECTION>${ctx.doc.slice(ctx.to, end)}`,
    "```",
    "Reply with only the replacement for the selection.",
  ].join("\n");
}

export interface CommitContext {
  staged: boolean;
  stat: string;
  diff: string;
  untracked: string[];
  recent: string[];
}

/** Taille maximale du diff envoyé pour rédiger un message de commit. */
const MAX_COMMIT_DIFF = 40_000;

/** Demande de message de commit : style des derniers commits, résumé puis diff (tronqué). */
export function commitPrompt(ctx: CommitContext): string {
  const diff = ctx.diff.length > MAX_COMMIT_DIFF ? `${ctx.diff.slice(0, MAX_COMMIT_DIFF)}\n[diff truncated]` : ctx.diff;
  const parts = [
    "Write the git commit message for the changes below.",
    "Use the same language and style as the recent commit subjects if there are any.",
    "Subject line of at most 72 characters; then, only if useful, a blank line and a few short bullet points.",
    "Describe what changes and why, not the file list. Reply with only the message.",
  ];
  if (ctx.recent.length) parts.push("", "Recent commit subjects:", ...ctx.recent.map((s) => `- ${s}`));
  parts.push("", ctx.staged ? "Staged changes:" : "Changes (everything will be committed):", ctx.stat.trim());
  if (ctx.untracked.length) parts.push("", "New files:", ...ctx.untracked.slice(0, 50).map((f) => `- ${f}`));
  if (diff.trim()) parts.push("", "Diff:", diff);
  return parts.join("\n");
}

/** Message de commit sans clôture Markdown ni lignes vides superflues. */
export function cleanCommitMessage(raw: string): string {
  return stripFences(raw.trim())
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Réponse de réécriture : sans clôtures ni balises, fin de ligne alignée sur l'original. */
export function cleanEdit(raw: string, original: string): string {
  let text = stripFences(raw).replace(/\r\n?/g, "\n").replace(/<\/?SELECTION>/g, "");
  if (original.endsWith("\n") && !text.endsWith("\n")) text += "\n";
  if (!original.endsWith("\n") && text.endsWith("\n")) text = text.replace(/\n+$/, "");
  return text;
}
