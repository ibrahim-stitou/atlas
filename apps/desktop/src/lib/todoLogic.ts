// Onglet « TODO » : repérage des marqueurs TODO, FIXME, HACK et XXX dans les commentaires du projet.
// La recherche elle-même est faite par ripgrep (commande `search_text`) ; ici, l'analyse des lignes.

export const TODO_TAGS = ["TODO", "FIXME", "HACK", "XXX"] as const;
export type TodoTag = (typeof TODO_TAGS)[number];

/** Expression envoyée à ripgrep : un marqueur en majuscules, en mot entier. */
export const TODO_QUERY = `\\b(${TODO_TAGS.join("|")})\\b`;

export interface TodoMatch {
  path: string;
  rel: string;
  line: number;
  column: number;
  text: string;
}

export interface TodoItem {
  path: string;
  rel: string;
  line: number;
  column: number;
  tag: TodoTag;
  /** Texte qui suit le marqueur, sans ponctuation ni fin de commentaire. */
  note: string;
}

export interface TodoGroup {
  path: string;
  rel: string;
  items: TodoItem[];
}

// Marqueur suivi d'une note facultative : « TODO: x », « TODO(ibrahim) x », « FIXME - x ».
const MARK = new RegExp(`\\b(${TODO_TAGS.join("|")})\\b(?:\\([^)]*\\))?\\s*[:\\-–]?\\s*(.*)$`);
// Le marqueur doit être dans un commentaire : précédé d'un début de commentaire sur la ligne.
const COMMENT = /(\/\/|\/\*|^\s*\*|#|<!--|--|;|%|\{#|@\*|'''|""")/;
// Fins de commentaire à retirer de la note.
const CLOSERS = /\s*(\*\/|-->|#\}|\*@)\s*$/;

/** Analyse une ligne trouvée par ripgrep ; `null` si le marqueur n'est pas dans un commentaire. */
export function parseTodo(m: TodoMatch): TodoItem | null {
  const found = MARK.exec(m.text);
  if (!found) return null;
  const before = m.text.slice(0, found.index);
  if (!COMMENT.test(before)) return null;
  const note = found[2].replace(CLOSERS, "").trim();
  return { path: m.path, rel: m.rel, line: m.line, column: found.index, tag: found[1] as TodoTag, note };
}

/** Marqueurs retenus (filtrés par étiquette et par texte), groupés par fichier dans l'ordre alphabétique. */
export function groupTodos(matches: TodoMatch[], tags: ReadonlySet<TodoTag>, text = ""): TodoGroup[] {
  const needle = text.trim().toLowerCase();
  const byFile = new Map<string, TodoGroup>();
  for (const m of matches) {
    const item = parseTodo(m);
    if (!item || !tags.has(item.tag)) continue;
    if (needle && !`${item.note} ${item.rel} ${item.tag}`.toLowerCase().includes(needle)) continue;
    let group = byFile.get(item.path);
    if (!group) byFile.set(item.path, (group = { path: item.path, rel: item.rel, items: [] }));
    group.items.push(item);
  }
  const groups = [...byFile.values()];
  for (const g of groups) g.items.sort((a, b) => a.line - b.line);
  return groups.sort((a, b) => a.rel.localeCompare(b.rel));
}
