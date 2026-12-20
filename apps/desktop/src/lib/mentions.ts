// Contexte des mentions du panneau Claude : chaque @ est remplacé, à l'envoi, par ce qu'il désigne.
import { type ContextBlock, findMentions, SPECIAL_MENTIONS } from "./claudeLogic";
import { contextProviders, provide } from "./contextProviders";
import { rank } from "./fuzzy";
import { type FileItem, git } from "./ipc";
import { repo } from "./git";
import { diagnostics } from "./lsp";
import { extensionOf } from "./languages";
import { norm, relativeTo } from "./paths";
import { files } from "./project";
import { terminalText } from "./terminalBuffer";
import { editorSnapshot, fileText, workspace } from "./workspace";

/** Au-delà, le fichier n'est pas joint : Claude le lira lui-même s'il en a besoin. */
const MAX_FILE_CHARS = 60_000;
const MAX_PROBLEMS = 80;
/** Diff joint pour @changements, nouveaux fichiers compris. */
const MAX_CHANGES_CHARS = 80_000;

export interface MentionOption {
  /** Texte inséré après le @. */
  name: string;
  detail: string;
  special: boolean;
  /** Fournisseur qui attend un argument : inséré avec `:`, sans espace. */
  argument?: boolean;
}

/** Propositions pour la mention en cours de saisie : spéciales d'abord, puis fichiers du projet. */
export async function mentionOptions(query: string): Promise<MentionOption[]> {
  const q = query.toLowerCase();
  const providers = contextProviders();
  // `@jira:…` : l'argument se tape librement.
  const colon = q.indexOf(":");
  if (colon >= 0 && providers.some((p) => p.name === q.slice(0, colon))) return [];
  const provided = providers
    .filter((p) => p.name.startsWith(q))
    .map((p) => ({ name: p.name, detail: `${p.argument ? `${p.argument} · ` : ""}${p.description} · ${p.extensionName}`, special: true, argument: !!p.argument }));
  const specials = SPECIAL_MENTIONS.filter((m) => [m.name, ...m.aliases].some((n) => n.startsWith(q))).map((m) => ({
    name: m.name,
    detail: m.detail,
    special: true,
  }));
  const list: FileItem[] = await files().catch(() => []);
  const found = query ? rank(list, query, (f) => f.rel, 12).map((r) => r.item) : list.slice(0, 8);
  return [...specials, ...provided, ...found.map((f) => ({ name: f.rel, detail: "Fichier", special: false }))];
}

function absolute(path: string): string {
  const root = workspace();
  if (/^([a-zA-Z]:)?[\\/]/.test(path) || !root) return path;
  return `${norm(root)}/${path}`;
}

/** Contexte à joindre pour les mentions du message ; `missing` liste celles qui n'ont rien donné. */
export async function resolveMentions(text: string): Promise<{ blocks: ContextBlock[]; missing: string[] }> {
  const blocks: ContextBlock[] = [];
  const missing: string[] = [];
  const root = workspace();
  const providers = contextProviders();
  for (const m of findMentions(text, new Set(providers.map((p) => p.name)))) {
    if (m.kind === "provider") {
      const p = providers.find((p) => p.name === m.name);
      const result = p ? await provide(p, m.query) : "fournisseur absent";
      if (typeof result === "string") missing.push(`@${m.name}${m.query ? `:${m.query}` : ""} (${result})`);
      else blocks.push(result);
    } else if (m.kind === "selection") {
      const snap = editorSnapshot();
      const sel = snap?.selections[0];
      if (!snap || !sel) {
        missing.push("@sélection (rien n'est sélectionné)");
        continue;
      }
      const lines = sel.start.line === sel.end.line ? `ligne ${sel.start.line}` : `lignes ${sel.start.line}-${sel.end.line}`;
      blocks.push({ title: `Sélection dans \`${relativeTo(root, snap.path)}\` (${lines}) :`, body: sel.text, lang: extensionOf(snap.path) });
    } else if (m.kind === "problems") {
      const lines: string[] = [];
      for (const [path, list] of Object.entries(diagnostics)) {
        for (const d of list) {
          const level = (d.severity ?? 1) === 1 ? "erreur" : d.severity === 2 ? "avertissement" : "info";
          lines.push(`${relativeTo(root, path)}:${d.range.start.line + 1} ${level}${d.source ? ` (${d.source})` : ""} : ${d.message}`);
        }
      }
      if (!lines.length) {
        missing.push("@problèmes (aucun problème signalé)");
        continue;
      }
      const shown = lines.slice(0, MAX_PROBLEMS);
      if (lines.length > shown.length) shown.push(`… et ${lines.length - shown.length} autres`);
      blocks.push({ title: "Problèmes signalés par les serveurs de langage :", body: shown.join("\n") });
    } else if (m.kind === "terminal") {
      const out = terminalText();
      if (!out) {
        missing.push("@terminal (aucun terminal ouvert)");
        continue;
      }
      blocks.push({ title: "Dernières lignes du terminal :", body: out, lang: "console" });
    } else if (m.kind === "changes") {
      const gitRoot = repo()?.root;
      const pending = gitRoot ? await git.pending(gitRoot).catch(() => null) : null;
      if (!gitRoot || !pending || (!pending.diff.trim() && !pending.untracked.length)) {
        missing.push(gitRoot ? "@changements (aucune modification)" : "@changements (pas de dépôt Git)");
        continue;
      }
      let body = pending.diff;
      for (const rel of pending.untracked) {
        if (body.length > MAX_CHANGES_CHARS) break;
        const content = await fileText(`${norm(gitRoot)}/${rel}`).catch(() => null);
        if (content !== null) body += `\n--- nouveau fichier ${rel}\n${content.slice(0, MAX_FILE_CHARS)}\n`;
      }
      if (body.length > MAX_CHANGES_CHARS) body = `${body.slice(0, MAX_CHANGES_CHARS)}\n… (diff tronqué)`;
      const scope = pending.staged ? "indexées" : "non commitées";
      blocks.push({ title: `Modifications ${scope} :\n${pending.stat.trim()}`, body, lang: "diff" });
    } else if (m.kind === "file") {
      try {
        // Chemin de l'index (même forme que les onglets) : la version ouverte est retrouvée.
        const indexed = (await files().catch(() => [] as FileItem[])).find((f) => f.rel === m.path);
        const content = await fileText(indexed?.path ?? absolute(m.path));
        blocks.push(
          content.length > MAX_FILE_CHARS
            ? { title: `Fichier \`${m.path}\` : trop long pour être joint, lis-le si besoin.`, body: `${content.slice(0, 2000)}\n…` }
            : { title: `Fichier \`${m.path}\` :`, body: content, lang: extensionOf(m.path) },
        );
      } catch {
        missing.push(`@${m.path} (fichier introuvable)`);
      }
    }
  }
  return { blocks, missing };
}
