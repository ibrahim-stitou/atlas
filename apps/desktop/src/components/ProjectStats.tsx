// Statistiques du projet : lignes par langage, plus gros fichiers, fichiers les plus modifiés (Git).
import { createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { fs, git, type ProjectStats as Stats } from "../lib/ipc";
import { t } from "../lib/i18n";
import { absoluteFrom } from "../lib/paths";
import { formatBytes, formatCount, topWithOthers } from "../lib/statsLogic";
import { openFile, workspace } from "../lib/workspace";
import { X } from "./Icons";

export const [statsOpen, setStatsOpen] = createSignal(false);

async function load(root: string): Promise<{ stats: Stats; churn: { path: string; commits: number }[] }> {
  const [stats, churn] = await Promise.all([fs.projectStats(root), git.churn(root).catch(() => [])]);
  return { stats, churn };
}

export function ProjectStats() {
  const [data, { refetch }] = createResource(() => (statsOpen() ? workspace() : null), load);

  onMount(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && statsOpen() && setStatsOpen(false);
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  const open = (rel: string) => {
    const root = workspace();
    if (!root) return;
    setStatsOpen(false);
    void openFile(absoluteFrom(root, rel));
  };

  return (
    <Show when={statsOpen()}>
      <div class="palette-backdrop" onClick={() => setStatsOpen(false)}>
        <div class="session-sheet project-stats" role="dialog" aria-label={t("Statistiques du projet")} onClick={(e) => e.stopPropagation()}>
          <header>
            <h4>{t("Statistiques du projet")}</h4>
            <span class="spacer" />
            <button class="link" onClick={() => void refetch()} disabled={data.loading}>
              {t("Actualiser")}
            </button>
            <button class="icon" title={t("Fermer (Échap)")} onClick={() => setStatsOpen(false)}>
              <X size={14} />
            </button>
          </header>
          <Show when={!data.error} fallback={<p class="muted">{String(data.error)}</p>}>
            <Show when={data()} fallback={<p class="muted">{t("Comptage en cours…")}</p>}>
              {(d) => {
                const s = () => d().stats;
                const maxLines = () => Math.max(1, ...s().extensions.map((e) => e.lines));
                return (
                  <>
                    <section class="stats-totals">
                      <div><strong>{formatCount(s().files)}</strong> {t("fichiers")}</div>
                      <div><strong>{formatCount(s().lines)}</strong> {t("lignes")}</div>
                      <div><strong>{formatBytes(s().bytes)}</strong></div>
                      <Show when={s().binary}>
                        <div class="muted">{formatCount(s().binary)} {t("binaires")}</div>
                      </Show>
                    </section>
                    <Show when={s().truncated}>
                      <p class="muted small">{t("Parcours arrêté à 100 000 fichiers.")}</p>
                    </Show>
                    <section>
                      <h4>{t("Par type de fichier")}</h4>
                      <table class="stats-table">
                        <thead>
                          <tr><th>{t("Type")}</th><th>{t("Fichiers")}</th><th>{t("Lignes")}</th><th /><th>{t("Taille")}</th></tr>
                        </thead>
                        <tbody>
                          <For each={topWithOthers(s().extensions, 12)}>
                            {(row) => (
                              <tr>
                                <td>{row.others ? t("{n} autres", { n: String(row.others) }) : row.extension ? `.${row.extension}` : t("(sans extension)")}</td>
                                <td class="num">{formatCount(row.files)}</td>
                                <td class="num">{formatCount(row.lines)}</td>
                                <td class="bar"><div class="meter"><div class="meter-fill" style={{ width: `${(row.lines / maxLines()) * 100}%` }} /></div></td>
                                <td class="num">{formatBytes(row.bytes)}</td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </section>
                    <section class="stats-columns">
                      <div>
                        <h4>{t("Plus gros fichiers")}</h4>
                        <For each={s().largest.slice(0, 10)}>
                          {(f) => (
                            <button class="stats-file" title={f.rel} onClick={() => open(f.rel)}>
                              <span>{f.rel}</span><span class="num">{formatBytes(f.bytes)}</span>
                            </button>
                          )}
                        </For>
                      </div>
                      <div>
                        <h4>{t("Les plus modifiés (Git)")}</h4>
                        <Show when={d().churn.length} fallback={<p class="muted small">{t("Pas d'historique Git.")}</p>}>
                          <For each={d().churn.slice(0, 10)}>
                            {(f) => (
                              <button class="stats-file" title={f.path} onClick={() => open(f.path)}>
                                <span>{f.path}</span><span class="num">{f.commits === 1 ? t("1 commit") : t("{n} commits", { n: String(f.commits) })}</span>
                              </button>
                            )}
                          </For>
                        </Show>
                      </div>
                    </section>
                  </>
                );
              }}
            </Show>
          </Show>
        </div>
      </div>
    </Show>
  );
}
