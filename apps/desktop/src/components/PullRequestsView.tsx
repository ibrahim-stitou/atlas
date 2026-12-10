// Pull requests GitHub : liste, détail (description, discussion, fichiers), commentaires et revues.
import DOMPurify from "dompurify";
import { marked } from "marked";
import { ask } from "@tauri-apps/plugin-dialog";
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { absPath, refreshGit, repo } from "../lib/git";
import { age } from "../lib/gitLogic";
import { type ChangedFile, git, github } from "../lib/ipc";
import { notifyError, notifyInfo } from "../lib/notify";
import { baseName, parentOf } from "../lib/paths";
import { ghError, type PrDetail, prOpen, type PrSummary, REVIEW_LABELS, setPrOpen, timeline } from "../lib/pullRequests";
import { reloadCleanTabs } from "../lib/workspace";
import { diffTarget, setDiffTarget } from "./DiffView";

const STATES: [string, string][] = [
  ["open", "Ouvertes"],
  ["merged", "Fusionnées"],
  ["closed", "Fermées"],
  ["all", "Toutes"],
];

const md = (text: string) => DOMPurify.sanitize(marked.parse(text || "", { async: false }) as string);
const since = (iso: string) => age(Date.parse(iso) / 1000);

export function PullRequestsView() {
  const [state, setState] = createSignal("open");
  const [list, setList] = createSignal<PrSummary[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [selected, setSelected] = createSignal<number | null>(null);
  const [detail, setDetail] = createSignal<PrDetail | null>(null);
  const [files, setFiles] = createSignal<{ base: string; head: string; files: ChangedFile[] } | null>(null);
  const [fetching, setFetching] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  const [posting, setPosting] = createSignal(false);

  const close = () => setPrOpen(false);
  const root = () => repo()?.root ?? "";

  async function load() {
    if (!prOpen() || !root()) return;
    setLoading(true);
    setError(null);
    try {
      const prs: PrSummary[] = await github.prList(root(), state());
      setList(prs);
      if (!prs.some((p) => p.number === selected())) setSelected(prs[0]?.number ?? null);
    } catch (e) {
      setList([]);
      setSelected(null);
      setError(ghError(e));
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(n: number | null) {
    setDetail(null);
    setFiles(null);
    if (n === null) return;
    try {
      const d: PrDetail = await github.prView(root(), n);
      if (selected() === n) setDetail(d);
    } catch (e) {
      notifyError(ghError(e));
    }
  }

  createEffect(on([prOpen, state], () => void load()));
  createEffect(on(selected, (n) => void loadDetail(n)));

  /** Récupère les révisions de la pull request pour comparer ses fichiers localement. */
  async function fetchFiles() {
    const d = detail();
    if (!d) return;
    setFetching(true);
    try {
      const revs = await github.prFetch(root(), d.number, d.baseRefName);
      const changed = await git.diffFiles(root(), revs.base, revs.head);
      if (detail()?.number === d.number) setFiles({ ...revs, files: changed });
    } catch (e) {
      notifyError(ghError(e));
    } finally {
      setFetching(false);
    }
  }

  function openDiff(f: ChangedFile) {
    const fs = files();
    const d = detail();
    if (!fs || !d) return;
    setDiffTarget({
      kind: "revs",
      path: absPath(f.path),
      rel: f.path,
      oldRel: f.from ?? undefined,
      a: f.status === "A" ? null : fs.base,
      b: f.status === "D" ? null : fs.head,
      label: `#${d.number} · ${d.baseRefName} ↔ ${d.headRefName}`,
    });
  }

  async function post(kind: "comment" | "approve" | "request-changes" | "review-comment") {
    const d = detail();
    const body = draft().trim();
    if (!d) return;
    if (kind !== "approve" && !body) return void notifyInfo("Écrivez d'abord un message.");
    const what = { comment: "Publier ce commentaire", approve: "Approuver", "request-changes": "Demander des modifications sur", "review-comment": "Publier cette revue sur" }[kind];
    const ok = await ask(`${what} la pull request #${d.number} sur GitHub ?`, { title: "GitHub", okLabel: "Publier", cancelLabel: "Annuler" });
    if (!ok) return;
    setPosting(true);
    try {
      if (kind === "comment") await github.prComment(root(), d.number, body);
      else await github.prReview(root(), d.number, kind === "review-comment" ? "comment" : kind, body);
      setDraft("");
      notifyInfo(`Pull request #${d.number} : publié.`);
      await loadDetail(d.number);
    } catch (e) {
      notifyError(ghError(e));
    } finally {
      setPosting(false);
    }
  }

  async function checkout() {
    const d = detail();
    if (!d) return;
    try {
      await github.prCheckout(root(), d.number);
      notifyInfo(`Branche de la pull request #${d.number} extraite.`);
      refreshGit();
      await reloadCleanTabs();
    } catch (e) {
      notifyError(ghError(e));
    }
  }

  // Un lien ne doit pas faire naviguer la fenêtre : il est copié.
  const onLink = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.href;
    if (/^https?:/i.test(href)) void navigator.clipboard.writeText(href).then(() => notifyInfo(`Lien copié : ${href}`));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && prOpen() && !e.defaultPrevented && !diffTarget()) close();
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  return (
    <div class="git-log pr-view" classList={{ hidden: !prOpen() }}>
      <header class="diff-header">
        <span class="diff-title">Pull requests GitHub</span>
        <span class="pr-states">
          <For each={STATES}>
            {([id, label]) => (
              <button classList={{ active: state() === id }} onClick={() => setState(id)}>
                {label}
              </button>
            )}
          </For>
        </span>
        <span class="spacer" />
        <button title="Actualiser" disabled={loading()} onClick={() => void load()}>
          ⟳
        </button>
        <button title="Fermer (Échap)" onClick={close}>
          ×
        </button>
      </header>
      <div class="log-body">
        <div class="log-list pr-list">
          <Show when={error()}>
            <p class="empty pr-error">{error()}</p>
          </Show>
          <Show when={!error() && !loading() && list().length === 0}>
            <p class="empty">Aucune pull request.</p>
          </Show>
          <For each={list()}>
            {(p) => (
              <div class="pr-row" classList={{ selected: selected() === p.number }} onClick={() => setSelected(p.number)}>
                <div class="pr-title">
                  <span class="pr-number">#{p.number}</span> {p.title}
                  <Show when={p.isDraft}>
                    <span class="log-ref draft">brouillon</span>
                  </Show>
                </div>
                <div class="pr-sub">
                  {p.author?.login ?? "?"} · {p.headRefName} → {p.baseRefName} · {since(p.updatedAt)}
                  <Show when={REVIEW_LABELS[p.reviewDecision]}>
                    {" "}
                    · <span class={`pr-decision ${p.reviewDecision}`}>{REVIEW_LABELS[p.reviewDecision]}</span>
                  </Show>
                  <span class="pr-stat">
                    <span class="add">+{p.additions}</span> <span class="del">−{p.deletions}</span>
                  </span>
                </div>
              </div>
            )}
          </For>
        </div>
        <aside class="log-detail pr-detail" onClick={onLink}>
          <Show when={detail()} fallback={<p class="empty">{selected() ? "Chargement…" : "Sélectionnez une pull request."}</p>}>
            {(d) => (
              <>
                <h3>
                  {d().title} <span class="muted">#{d().number}</span>
                </h3>
                <div class="pr-sub">
                  {d().state === "OPEN" ? (d().isDraft ? "Brouillon" : "Ouverte") : d().state === "MERGED" ? "Fusionnée" : "Fermée"} · {d().author?.login ?? "?"} ·{" "}
                  {d().headRefName} → {d().baseRefName} · ouverte {since(d().createdAt)}
                </div>
                <div class="pr-actions">
                  <button onClick={() => void checkout()} title="gh pr checkout : extrait la branche de la pull request">
                    Extraire la branche
                  </button>
                  <button onClick={() => void navigator.clipboard.writeText(d().url)}>Copier le lien</button>
                </div>
                <div class="markdown-preview pr-body" innerHTML={d().body.trim() ? md(d().body) : "<p><em>Pas de description.</em></p>"} />
                <div class="scm-group">
                  <span>Fichiers</span>
                  <span class="spacer" />
                  <span class="count">{d().files.length}</span>
                </div>
                <Show
                  when={files()}
                  fallback={
                    <>
                      <For each={d().files}>
                        {(f) => (
                          <div class="scm-file" title={f.path}>
                            <span class="scm-name">{baseName(f.path)}</span>
                            <span class="scm-dir">{f.path.includes("/") ? parentOf(f.path) : ""}</span>
                            <span class="pr-stat">
                              <span class="add">+{f.additions}</span> <span class="del">−{f.deletions}</span>
                            </span>
                          </div>
                        )}
                      </For>
                      <button class="log-more" disabled={fetching()} onClick={() => void fetchFiles()} title="Récupère les commits de la pull request (git fetch) pour comparer ses fichiers">
                        {fetching() ? "Récupération…" : "Récupérer et comparer les fichiers"}
                      </button>
                    </>
                  }
                >
                  {(fs) => (
                    <For each={fs().files}>
                      {(f) => (
                        <div class="scm-file" title={f.from ? `${f.from} → ${f.path}` : f.path} onClick={() => openDiff(f)}>
                          <span class="scm-name">{baseName(f.path)}</span>
                          <span class="scm-dir">{f.path.includes("/") ? parentOf(f.path) : ""}</span>
                          <span class={`git-letter git-${f.status}`}>{f.status}</span>
                        </div>
                      )}
                    </For>
                  )}
                </Show>
                <div class="scm-group">
                  <span>Discussion</span>
                  <span class="spacer" />
                  <span class="count">{timeline(d()).length}</span>
                </div>
                <For each={timeline(d())}>
                  {(t) => (
                    <div class="pr-comment">
                      <div class="pr-sub">
                        <strong>{t.author}</strong> · {since(t.at)}
                        <Show when={t.state && REVIEW_LABELS[t.state]}>
                          {" "}
                          · <span class={`pr-decision ${t.state}`}>{REVIEW_LABELS[t.state!]}</span>
                        </Show>
                      </div>
                      <Show when={t.body.trim()}>
                        <div class="markdown-preview" innerHTML={md(t.body)} />
                      </Show>
                    </div>
                  )}
                </For>
                <Show when={d().state === "OPEN"}>
                  <textarea class="scm-message pr-draft" rows={4} placeholder="Commentaire ou message de revue (Markdown)" value={draft()} onInput={(e) => setDraft(e.currentTarget.value)} />
                  <div class="pr-actions">
                    <button class="primary" disabled={posting() || !draft().trim()} onClick={() => void post("comment")}>
                      Commenter
                    </button>
                    <button disabled={posting()} onClick={() => void post("approve")}>
                      Approuver
                    </button>
                    <button disabled={posting() || !draft().trim()} onClick={() => void post("request-changes")}>
                      Demander des modifications
                    </button>
                    <button disabled={posting() || !draft().trim()} onClick={() => void post("review-comment")} title="Revue sans approbation ni demande de modification">
                      Revue : commentaire
                    </button>
                  </div>
                </Show>
              </>
            )}
          </Show>
        </aside>
      </div>
    </div>
  );
}
