// Onglet « TODO » du panneau du bas : marqueurs TODO, FIXME, HACK et XXX des commentaires du
// projet, groupés par fichier. Recherche ripgrep à l'ouverture de l'onglet et sur demande.
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import { t } from "../lib/i18n";
import { fs } from "../lib/ipc";
import { groupTodos, TODO_QUERY, TODO_TAGS, type TodoMatch, type TodoTag } from "../lib/todoLogic";
import { panelTab, terminalVisible } from "../lib/ui";
import { openFile, workspace } from "../lib/workspace";

const MAX = 5000;
const [matches, setMatches] = createSignal<TodoMatch[]>([]);
const [truncated, setTruncated] = createSignal(false);
const [loading, setLoading] = createSignal(false);
const [error, setError] = createSignal<string | null>(null);
const [tags, setTags] = createSignal<ReadonlySet<TodoTag>>(new Set(TODO_TAGS));
const [text, setText] = createSignal("");
const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set());

/** Relance la recherche des marqueurs dans le dossier ouvert. */
export async function refreshTodos() {
  const root = workspace();
  if (!root) return setMatches([]);
  setLoading(true);
  setError(null);
  try {
    const result = await fs.search(root, { query: TODO_QUERY, regex: true, caseSensitive: true, wholeWord: false, maxResults: MAX });
    setMatches(result.matches);
    setTruncated(result.truncated);
  } catch (e) {
    setError(String(e));
  } finally {
    setLoading(false);
  }
}

export const todoGroups = createMemo(() => groupTodos(matches(), tags(), text()));
export const todoCount = createMemo(() => todoGroups().reduce((n, g) => n + g.items.length, 0));

const CLASS: Record<TodoTag, string> = { TODO: "info", FIXME: "error", HACK: "warning", XXX: "warning" };

export function TodoView() {
  // Recherche à chaque ouverture de l'onglet et à chaque changement de dossier.
  createEffect(on([() => panelTab() === "todo" && terminalVisible(), workspace], ([shown]) => shown && void refreshTodos()));

  const toggleTag = (tag: TodoTag) => {
    const next = new Set(tags());
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    setTags(next);
  };
  const toggle = (path: string) => {
    const next = new Set(collapsed());
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setCollapsed(next);
  };

  return (
    <div class="problems-view todo-view">
      <div class="problems-filters">
        <input class="problems-search" placeholder={t("Filtrer (texte, fichier)")} value={text()} onInput={(e) => setText(e.currentTarget.value)} spellcheck={false} />
        <For each={TODO_TAGS}>
          {(tag) => (
            <button class={`problems-toggle todo-tag ${CLASS[tag]}`} classList={{ on: tags().has(tag) }} aria-pressed={tags().has(tag)} onClick={() => toggleTag(tag)}>
              {tag}
            </button>
          )}
        </For>
        <button class="problems-toggle" onClick={() => void refreshTodos()} disabled={loading()} title={t("Relancer la recherche")}>
          {loading() ? t("Recherche…") : t("Actualiser")}
        </button>
        <span class="spacer" />
        <span class="hint">
          {t("{n} marqueur(s)", { n: todoCount() })}
          {truncated() ? ` · ${t("limite de {max} atteinte", { max: MAX })}` : ""}
        </span>
      </div>
      <div class="problems-list">
        <Show when={!error()} fallback={<div class="hint problems-empty">{error()}</div>}>
          <Show
            when={todoGroups().length}
            fallback={<div class="hint problems-empty">{workspace() ? t("Aucun TODO, FIXME ni HACK dans les commentaires.") : t("Ouvrez un dossier pour lister ses TODO.")}</div>}
          >
            <For each={todoGroups()}>
              {(g) => (
                <div class="problems-file">
                  <div class="problems-file-row" onClick={() => toggle(g.path)}>
                    <span class="chevron">{collapsed().has(g.path) ? "›" : "⌄"}</span>
                    <span class="problems-file-name">{g.rel.split("/").pop()}</span>
                    <span class="problems-file-dir">{g.rel.split("/").slice(0, -1).join("/")}</span>
                    <span class="problems-count">{g.items.length}</span>
                  </div>
                  <Show when={!collapsed().has(g.path)}>
                    <For each={g.items}>
                      {(item) => (
                        <div class="problems-item todo-item" onClick={() => void openFile(item.path, { line: item.line, column: item.column })} title={item.note}>
                          <span class={`todo-badge ${CLASS[item.tag]}`}>{item.tag}</span>
                          <span class="problems-message">{item.note || t("(sans description)")}</span>
                          <span class="problems-source">[{item.line}]</span>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  );
}
