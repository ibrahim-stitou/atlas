import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { fs, type SearchMatch, type SearchResult } from "../lib/ipc";
import { searchFocus } from "../lib/ui";
import { openFile, workspace } from "../lib/workspace";

interface Group {
  rel: string;
  path: string;
  matches: SearchMatch[];
}

/** Repère la correspondance dans la ligne pour la surligner (best effort, côté JS). */
function locate(m: SearchMatch, query: string, caseSensitive: boolean, regex: boolean): [number, number] | null {
  // `column` compte des caractères Unicode ; on le convertit en indice UTF-16.
  const start = [...m.text].slice(0, m.column).join("").length;
  if (!regex) {
    const len = query.length;
    const slice = m.text.slice(start, start + len);
    const same = caseSensitive ? slice === query : slice.toLowerCase() === query.toLowerCase();
    return same ? [start, start + len] : null;
  }
  try {
    const re = new RegExp(query, caseSensitive ? "gu" : "giu");
    re.lastIndex = start;
    const found = re.exec(m.text);
    return found && found[0].length > 0 ? [found.index, found.index + found[0].length] : null;
  } catch {
    return null;
  }
}

export function SearchView() {
  const [query, setQuery] = createSignal("");
  const [caseSensitive, setCaseSensitive] = createSignal(false);
  const [regex, setRegex] = createSignal(false);
  const [wholeWord, setWholeWord] = createSignal(false);
  const [result, setResult] = createSignal<SearchResult | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [collapsed, setCollapsed] = createSignal(new Set<string>());
  let input!: HTMLInputElement;
  let seq = 0;

  createEffect(on(searchFocus, () => queueMicrotask(() => input?.select()), { defer: false }));

  const run = async () => {
    const root = workspace();
    const q = query();
    const id = ++seq;
    if (!root || !q) {
      setResult(null);
      setFailure(null);
      return;
    }
    setBusy(true);
    try {
      const res = await fs.search(root, { query: q, caseSensitive: caseSensitive(), regex: regex(), wholeWord: wholeWord() });
      if (id !== seq) return; // une recherche plus récente est partie entre-temps
      setResult(res);
      setFailure(null);
    } catch (e) {
      if (id === seq) setFailure(String(e));
    } finally {
      if (id === seq) setBusy(false);
    }
  };

  // Recherche à la frappe, après une courte pause.
  let timer: number | undefined;
  createEffect(
    on([query, caseSensitive, regex, wholeWord, workspace], () => {
      clearTimeout(timer);
      timer = window.setTimeout(run, 250);
    }),
  );
  onCleanup(() => clearTimeout(timer));

  const groups = createMemo<Group[]>(() => {
    const out: Group[] = [];
    for (const m of result()?.matches ?? []) {
      const last = out[out.length - 1];
      if (last && last.path === m.path) last.matches.push(m);
      else out.push({ rel: m.rel, path: m.path, matches: [m] });
    }
    return out;
  });

  const toggleGroup = (path: string) => {
    const next = new Set(collapsed());
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setCollapsed(next);
  };

  const Toggle = (props: { label: string; title: string; on: boolean; set: (v: boolean) => void }) => (
    <button class="toggle" classList={{ on: props.on }} title={props.title} onClick={() => props.set(!props.on)}>
      {props.label}
    </button>
  );

  return (
    <div class="search-view">
      <div class="search-box">
        <input
          ref={input}
          value={query()}
          placeholder="Rechercher dans les fichiers"
          spellcheck={false}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && void run()}
        />
        <div class="search-toggles">
          <Toggle label="Aa" title="Respecter la casse" on={caseSensitive()} set={setCaseSensitive} />
          <Toggle label="ab" title="Mot entier" on={wholeWord()} set={setWholeWord} />
          <Toggle label=".*" title="Expression régulière" on={regex()} set={setRegex} />
        </div>
      </div>
      <div class="search-summary">
        <Show when={failure()} fallback={
          <Show when={result()}>
            {(r) => (
              <span>
                {r().matches.length} résultat{r().matches.length > 1 ? "s" : ""} dans {groups().length} fichier
                {groups().length > 1 ? "s" : ""}
                {r().truncated ? " (limite atteinte)" : ""}
                {busy() ? " …" : ""}
              </span>
            )}
          </Show>
        }>
          {(f) => <span class="search-error">{f()}</span>}
        </Show>
      </div>
      <div class="search-results">
        <For each={groups()}>
          {(g) => (
            <>
              <div class="tree-row search-file" title={g.path} onClick={() => toggleGroup(g.path)}>
                <span class="tree-icon">{collapsed().has(g.path) ? "▸" : "▾"}</span>
                <span class="search-file-name">{g.rel.split("/").pop()}</span>
                <span class="search-file-dir">{g.rel.split("/").slice(0, -1).join("/")}</span>
                <span class="search-count">{g.matches.length}</span>
              </div>
              <Show when={!collapsed().has(g.path)}>
                <For each={g.matches}>
                  {(m) => {
                    const range = locate(m, query(), caseSensitive(), regex());
                    const text = m.text;
                    const lead = Math.max(0, (range?.[0] ?? 0) - 30);
                    return (
                      <div
                        class="tree-row search-hit"
                        title={`${m.rel}:${m.line}`}
                        // CodeMirror compte en unités UTF-16, la recherche en caractères.
                        onClick={() => void openFile(m.path, { line: m.line, column: [...m.text].slice(0, m.column).join("").length })}
                      >
                        <span class="search-line">{m.line}</span>
                        <Show when={range} fallback={text.trimStart()}>
                          {(r) => (
                            <>
                              {(lead > 0 ? "…" : "") + text.slice(lead, r()[0]).trimStart()}
                              <mark>{text.slice(r()[0], r()[1])}</mark>
                              {text.slice(r()[1])}
                            </>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </Show>
            </>
          )}
        </For>
      </div>
    </div>
  );
}
