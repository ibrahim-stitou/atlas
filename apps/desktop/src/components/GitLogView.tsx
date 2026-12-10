// Historique des commits : graphe, références, détail d'un commit et diff de ses fichiers.
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { absPath, repo } from "../lib/git";
import { logTarget, setLogTarget } from "../lib/gitLog";
import { age, type GraphRow, layoutGraph, parseRefs, shortHash } from "../lib/gitLogic";
import { cherryPick, createBranchAt, createTag, revertCommit } from "../lib/gitOps";
import { type ChangedFile, type CommitDetail, git, type GitCommit } from "../lib/ipc";
import { notifyError } from "../lib/notify";
import { baseName, parentOf } from "../lib/paths";
import { openMenu } from "./ContextMenu";
import { diffTarget, setDiffTarget } from "./DiffView";

const PAGE = 200;
const ROW = 24;
const LANE = 12;
export const GRAPH_COLORS = ["#4f9cf9", "#e8a33d", "#56b886", "#d66bd6", "#e5534b", "#3fb9c9", "#b8a24a", "#8b7cf6"];
const colorOf = (i: number) => GRAPH_COLORS[i % GRAPH_COLORS.length];

function Graph(props: { row: GraphRow; width: number }) {
  const x = (col: number) => col * LANE + LANE / 2;
  return (
    <svg class="log-graph" width={props.width * LANE + 4} height={ROW}>
      <For each={props.row.segments}>
        {(s) => {
          const x1 = x(s.x1);
          const x2 = x(s.x2);
          const y1 = s.y1 * ROW;
          const y2 = s.y2 * ROW;
          // Courbe pour un changement de colonne, trait droit sinon.
          const d = x1 === x2 ? `M${x1} ${y1}L${x2} ${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
          return <path d={d} stroke={colorOf(s.color)} stroke-width="1.6" fill="none" />;
        }}
      </For>
      <circle cx={x(props.row.lane)} cy={ROW / 2} r="3.6" fill={colorOf(props.row.color)} stroke="var(--bg)" stroke-width="1.2" />
    </svg>
  );
}

export function GitLogView() {
  const [commits, setCommits] = createSignal<GitCommit[]>([]);
  const [more, setMore] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [all, setAll] = createSignal(true);
  const [filter, setFilter] = createSignal("");
  const [selected, setSelected] = createSignal<string | null>(null);
  const [detail, setDetail] = createSignal<CommitDetail | null>(null);

  const close = () => setLogTarget(null);

  async function load(reset: boolean) {
    const t = logTarget();
    const r = repo();
    if (!t || !r) return;
    setLoading(true);
    try {
      const skip = reset ? 0 : commits().length;
      const page = await git.log(r.root, { skip, limit: PAGE, path: t.path, all: !t.path && all() });
      if (logTarget() !== t) return;
      setCommits(reset ? page : [...commits(), ...page]);
      setMore(page.length === PAGE);
      if (reset) setSelected(t.select ?? page[0]?.hash ?? null);
    } catch (e) {
      notifyError(String(e));
    } finally {
      setLoading(false);
    }
  }

  createEffect(on(logTarget, (t) => (t ? void load(true) : (setCommits([]), setSelected(null), setDetail(null)))));
  createEffect(on(all, () => logTarget() && void load(true), { defer: true }));

  createEffect(
    on(selected, async (hash) => {
      setDetail(null);
      const r = repo();
      if (!hash || !r) return;
      try {
        const d = await git.commitDetail(r.root, hash);
        if (selected() === hash) setDetail(d);
      } catch (e) {
        notifyError(String(e));
      }
    }),
  );

  const graph = createMemo(() => (logTarget()?.path ? null : layoutGraph(commits())));
  const graphWidth = createMemo(() => Math.max(1, ...(graph() ?? []).map((r) => r.width)));
  const shown = createMemo(() => {
    const q = filter().trim().toLowerCase();
    const list = commits().map((c, i) => ({ c, i }));
    if (!q) return list;
    return list.filter(({ c }) => c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.hash.startsWith(q));
  });
  const current = () => commits().find((c) => c.hash === selected()) ?? null;

  function openDiff(c: GitCommit, d: CommitDetail, f: ChangedFile) {
    setDiffTarget({
      kind: "revs",
      path: absPath(f.path),
      rel: f.path,
      oldRel: f.from ?? undefined,
      a: f.status === "A" || !d.base ? null : d.base,
      b: f.status === "D" ? null : c.hash,
      label: `${d.base ? shortHash(d.base) : "∅"} ↔ ${shortHash(c.hash)}`,
    });
  }

  const commitMenu = (e: MouseEvent, c: GitCommit) =>
    openMenu(e, [
      { label: "Copier le hash", run: () => void navigator.clipboard.writeText(c.hash) },
      { label: "Copier le message", run: () => void navigator.clipboard.writeText(c.subject) },
      "separator",
      { label: "Créer une branche ici…", run: () => void createBranchAt(c.hash).then(() => load(true)) },
      { label: "Créer une étiquette ici…", run: () => void createTag(c.hash).then(() => load(true)) },
      "separator",
      { label: "Cherry-pick sur la branche actuelle", run: () => void cherryPick(c.hash).then(() => load(true)) },
      { label: "Annuler ce commit (revert)…", run: () => void revertCommit(c.hash, c.subject).then(() => load(true)) },
    ]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && logTarget() && !e.defaultPrevented && !diffTarget()) close();
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  return (
    <div class="git-log" classList={{ hidden: !logTarget() }}>
      <header class="diff-header">
        <span class="diff-title">
          {logTarget()?.path ? `Historique de ${baseName(logTarget()!.path!)}` : "Historique des commits"}{" "}
          <span class="muted">
            {commits().length}
            {more() ? "+" : ""} commit{commits().length > 1 ? "s" : ""}
          </span>
        </span>
        <input class="log-filter" placeholder="Filtrer : message, auteur, hash" value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
        <Show when={!logTarget()?.path}>
          <label class="log-all" title="Toutes les branches, distantes comprises, et les étiquettes">
            <input type="checkbox" checked={all()} onChange={(e) => setAll(e.currentTarget.checked)} /> Toutes les branches
          </label>
        </Show>
        <span class="spacer" />
        <button title="Actualiser" onClick={() => void load(true)}>
          ⟳
        </button>
        <button title="Fermer (Échap)" onClick={close}>
          ×
        </button>
      </header>
      <div class="log-body">
        <div class="log-list">
          <For each={shown()}>
            {({ c, i }) => (
              <div
                class="log-row"
                classList={{ selected: selected() === c.hash }}
                style={{ height: `${ROW}px` }}
                onClick={() => setSelected(c.hash)}
                onContextMenu={(e) => commitMenu(e, c)}
              >
                <Show when={graph() && !filter().trim()}>
                  <Graph row={graph()![i]} width={graphWidth()} />
                </Show>
                <span class="log-subject">
                  <For each={parseRefs(c.refs)}>{(r) => <span class={`log-ref ${r.kind}`}>{r.name}</span>}</For>
                  {c.subject}
                </span>
                <span class="log-author">{c.author}</span>
                <span class="log-date" title={new Date(c.time * 1000).toLocaleString()}>
                  {age(c.time)}
                </span>
                <span class="log-hash">{shortHash(c.hash)}</span>
              </div>
            )}
          </For>
          <Show when={more()}>
            <button class="log-more" disabled={loading()} onClick={() => void load(false)}>
              {loading() ? "Chargement…" : "Charger plus"}
            </button>
          </Show>
          <Show when={!loading() && commits().length === 0}>
            <p class="empty">Aucun commit.</p>
          </Show>
        </div>
        <aside class="log-detail">
          <Show when={current()} fallback={<p class="empty">Sélectionnez un commit.</p>}>
            {(c) => (
              <>
                <div class="log-meta">
                  <code class="log-full-hash" title="Copier" onClick={() => void navigator.clipboard.writeText(c().hash)}>
                    {c().hash}
                  </code>
                  <div>
                    {c().author} &lt;{c().email}&gt; · {new Date(c().time * 1000).toLocaleString()}
                  </div>
                  <Show when={detail() && detail()!.committer !== c().author}>
                    <div class="muted">Validé par {detail()!.committer}</div>
                  </Show>
                  <Show when={c().parents.length > 1}>
                    <div class="muted">Fusion de {c().parents.map(shortHash).join(" + ")} · fichiers comparés au premier parent</div>
                  </Show>
                </div>
                <pre class="log-message">{detail()?.message ?? c().subject}</pre>
                <Show when={detail()}>
                  {(d) => (
                    <div class="log-files">
                      <div class="scm-group">
                        <span>Fichiers</span>
                        <span class="spacer" />
                        <span class="count">{d().files.length}</span>
                      </div>
                      <For each={d().files}>
                        {(f) => (
                          <div class="scm-file" title={f.from ? `${f.from} → ${f.path}` : f.path} onClick={() => openDiff(c(), d(), f)}>
                            <span class="scm-name">{baseName(f.path)}</span>
                            <span class="scm-dir">{f.path.includes("/") ? parentOf(f.path) : ""}</span>
                            <span class={`git-letter git-${f.status}`}>{f.status}</span>
                          </div>
                        )}
                      </For>
                    </div>
                  )}
                </Show>
              </>
            )}
          </Show>
        </aside>
      </div>
    </div>
  );
}
