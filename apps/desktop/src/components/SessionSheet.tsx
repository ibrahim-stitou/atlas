// Fiche « Session » : identité de la session, tokens par modèle, jauge de contexte, quota ou
// budget, actions (compacter, redémarrer, nouvelle session) et historique local de consommation.
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { save } from "@tauri-apps/plugin-dialog";
import {
  clearUsageHistory,
  contextPercent,
  quota,
  requestSessionAction,
  sessionSheetOpen,
  setSessionSheetOpen,
  stats,
  usageHistory,
} from "../lib/claude";
import { authStatus, hasSubscription } from "../lib/claudeAccount";
import { formatTokens } from "../lib/claudeLogic";
import {
  AUTOCOMPACT_BUFFER,
  dailyTotals,
  historyCsv,
  monthSpend,
  percentOf,
  totalsBy,
  totalTokens,
  untilText,
  type QuotaWindow,
} from "../lib/claudeUsage";
import { t } from "../lib/i18n";
import { claude, fs } from "../lib/ipc";
import { notifyError, notifyInfo } from "../lib/notify";
import { baseName } from "../lib/paths";
import { settings } from "../lib/settings";
import { openFile, workspace } from "../lib/workspace";
import { X } from "./Icons";

const money = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(4));
const duration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
};

function Meter(props: { percent: number; marker?: number; warn?: number }) {
  return (
    <div class="meter" classList={{ high: props.warn != null && props.warn > 0 && props.percent >= props.warn }}>
      <span class="meter-fill" style={{ width: `${props.percent}%` }} />
      <Show when={props.marker != null}>
        <span class="meter-marker" style={{ left: `${props.marker}%` }} title={t("Compaction automatique")} />
      </Show>
    </div>
  );
}

function QuotaRow(props: { label: string; w: QuotaWindow }) {
  const reset = () => untilText(props.w.resetsAt);
  return (
    <div class="sheet-row">
      <span class="sheet-key">{t(props.label)}</span>
      <Meter percent={props.w.percent} warn={settings["claude.quotaAlert"]} />
      <span class="sheet-val">
        {props.w.percent} %<Show when={reset()}>{(r) => <span class="muted"> · {t("réinitialisé dans {d}", { d: r() })}</span>}</Show>
      </span>
    </div>
  );
}

/** Histogramme du coût par jour (30 jours), un survol par barre. */
function CostChart() {
  const days = createMemo(() => dailyTotals(usageHistory(), 30));
  const max = createMemo(() => Math.max(...days().map((d) => d.cost), 0.0001));
  const [hover, setHover] = createSignal<number | null>(null);
  const W = 300;
  const H = 70;
  const step = W / 30;
  const bar = step - 2;
  return (
    <div class="cost-chart">
      <svg viewBox={`0 0 ${W} ${H + 1}`} preserveAspectRatio="none" role="img" aria-label={t("Coût par jour, 30 derniers jours")}>
        <line x1="0" x2={W} y1={H + 0.5} y2={H + 0.5} class="axis" />
        <For each={days()}>
          {(d, i) => {
            const h = () => (d.cost > 0 ? Math.max(2, (d.cost / max()) * H) : 0);
            return (
              <g onMouseEnter={() => setHover(i())} onMouseLeave={() => setHover(null)}>
                <rect x={i() * step} y="0" width={step} height={H} class="hit" />
                <path
                  class="bar"
                  classList={{ on: hover() === i() }}
                  d={h() > 0 ? roundedTop(i() * step + 1, H - h(), bar, h(), Math.min(2, bar / 2, h())) : ""}
                />
              </g>
            );
          }}
        </For>
      </svg>
      <div class="cost-chart-legend">
        <Show
          when={hover() != null && days()[hover()!]}
          fallback={<span class="muted">{t("30 jours · max {m} $ / jour", { m: money(max() === 0.0001 ? 0 : max()) })}</span>}
        >
          {(d) => (
            <span>
              {new Date(`${d().day}T12:00:00`).toLocaleDateString()} · <strong>{money(d().cost)} $</strong> · {formatTokens(d().tokens)} {t("jetons")}
            </span>
          )}
        </Show>
      </div>
    </div>
  );
}

/** Barre dont seul le haut est arrondi (ancrée sur la ligne de base). */
function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function SessionSheet() {
  const [tab, setTab] = createSignal<"session" | "history">("session");
  const [instruction, setInstruction] = createSignal("");

  onMount(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && sessionSheetOpen() && setSessionSheetOpen(false);
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  const copyId = async (id: string) => {
    await navigator.clipboard.writeText(id).catch(() => {});
    notifyInfo(t("Identifiant de session copié."));
  };

  const openTranscript = async (id: string) => {
    const dir = workspace();
    const path = dir ? await claude.transcriptPath(dir, id).catch(() => null) : null;
    if (!path) return notifyInfo(t("Transcription introuvable (session pas encore écrite sur le disque)."));
    setSessionSheetOpen(false);
    await openFile(path);
  };

  const exportCsv = async () => {
    const path = await save({ defaultPath: "atlas-claude-usage.csv", filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (!path) return;
    try {
      await fs.writeFile(path, historyCsv(usageHistory()));
      notifyInfo(t("Historique exporté."));
    } catch (e) {
      notifyError(String(e));
    }
  };

  const act = (action: Parameters<typeof requestSessionAction>[0]) => {
    requestSessionAction(action);
    setSessionSheetOpen(false);
  };

  const budget = () => settings["claude.monthlyBudget"];
  const spent = () => monthSpend(usageHistory());

  return (
    <Show when={sessionSheetOpen()}>
      <div class="palette-backdrop" onClick={() => setSessionSheetOpen(false)}>
        <div class="session-sheet" role="dialog" aria-label={t("Session Claude")} onClick={(e) => e.stopPropagation()}>
          <header>
            <button classList={{ on: tab() === "session" }} onClick={() => setTab("session")}>
              {t("Session")}
            </button>
            <button classList={{ on: tab() === "history" }} onClick={() => setTab("history")}>
              {t("Historique")}
            </button>
            <span class="spacer" />
            <button class="icon" title={t("Fermer (Échap)")} onClick={() => setSessionSheetOpen(false)}>
              <X size={14} />
            </button>
          </header>

          <Show when={tab() === "session"}>
            <Show when={stats()} fallback={<p class="muted">{t("Aucune session Claude en cours : envoyez un message dans le panneau Claude.")}</p>}>
              {(s) => (
                <>
                  <section>
                    <div class="sheet-row">
                      <span class="sheet-key">{t("Identifiant")}</span>
                      <Show when={s().sessionId} fallback={<span>—</span>}>
                        {(id) => (
                          <span class="sheet-val">
                            <code>{id()}</code>{" "}
                            <button class="link" onClick={() => void copyId(id())}>{t("Copier")}</button>{" "}
                            <button class="link" onClick={() => void openTranscript(id())}>{t("Transcription")}</button>
                          </span>
                        )}
                      </Show>
                    </div>
                    <div class="sheet-row"><span class="sheet-key">{t("Modèle")}</span><span class="sheet-val">{s().model ?? "—"}</span></div>
                    <div class="sheet-row"><span class="sheet-key">{t("Mode d'autorisation")}</span><span class="sheet-val">{s().permissionMode ?? "—"}</span></div>
                    <div class="sheet-row"><span class="sheet-key">{t("Dossier")}</span><span class="sheet-val" title={s().cwd}>{s().cwd ?? "—"}</span></div>
                    <div class="sheet-row"><span class="sheet-key">Claude Code</span><span class="sheet-val">{s().version ?? "—"}</span></div>
                    <div class="sheet-row">
                      <span class="sheet-key">{t("Outils")}</span>
                      <span class="sheet-val" title={s().tools.join(", ")}>{s().tools.length}</span>
                    </div>
                    <div class="sheet-row">
                      <span class="sheet-key">{t("Serveurs MCP")}</span>
                      <span class="sheet-val">
                        {s().mcpServers.length ? s().mcpServers.map((m) => `${m.name} (${m.status})`).join(", ") : "—"}
                      </span>
                    </div>
                    <div class="sheet-row">
                      <span class="sheet-key">{t("Tours")}</span>
                      <span class="sheet-val">
                        {s().turns} · {t("durée {d}, dont API {a}", { d: duration(s().durationMs), a: duration(s().apiMs) })}
                      </span>
                    </div>
                  </section>

                  <section>
                    <h4>{t("Contexte")}</h4>
                    <div class="sheet-row">
                      <span class="sheet-key">{formatTokens(s().context)} / {formatTokens(s().contextWindow)}</span>
                      <Meter
                        percent={contextPercent(s())}
                        marker={percentOf(s().contextWindow - AUTOCOMPACT_BUFFER, s().contextWindow)}
                        warn={settings["claude.contextAlert"]}
                      />
                      <span class="sheet-val">{contextPercent(s())} %</span>
                    </div>
                    <div class="sheet-compact">
                      <input
                        placeholder={t("Consigne de compaction (facultative)")}
                        value={instruction()}
                        onInput={(e) => setInstruction(e.currentTarget.value)}
                      />
                      <button onClick={() => act({ kind: "compact", instruction: instruction().trim() || undefined })}>{t("Compacter")}</button>
                    </div>
                  </section>

                  <section>
                    <h4>{t("Consommation de la session")}</h4>
                    <table class="usage-table">
                      <thead>
                        <tr>
                          <th>{t("Modèle")}</th>
                          <th>{t("Entrée")}</th>
                          <th>{t("Sortie")}</th>
                          <th>{t("Cache lu")}</th>
                          <th>{t("Cache écrit")}</th>
                          <th>$</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={Object.entries(s().models)} fallback={<tr><td colSpan={6} class="muted">{t("Rien encore : les chiffres arrivent à la fin de chaque tour.")}</td></tr>}>
                          {([model, u]) => (
                            <tr title={`${totalTokens(u).toLocaleString()} ${t("jetons")}`}>
                              <td>{model}</td>
                              <td>{formatTokens(u.input)}</td>
                              <td>{formatTokens(u.output)}</td>
                              <td>{formatTokens(u.cacheRead)}</td>
                              <td>{formatTokens(u.cacheWrite)}</td>
                              <td>{money(u.cost)}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                    <p class="muted small">{t("Coût estimé par Claude Code au prix public ; inclus dans l'abonnement le cas échéant.")}</p>
                  </section>
                </>
              )}
            </Show>

            <section>
              <h4>{t("Tokens restants")}</h4>
              <Show
                when={quota()}
                fallback={
                  <Show
                    when={budget() > 0}
                    fallback={
                      <p class="muted small">
                        {hasSubscription(authStatus())
                          ? t("Le quota de l'abonnement s'affiche après la première réponse.")
                          : t("Fixez un budget mensuel dans les paramètres (Claude) pour suivre la dépense d'une clé API.")}
                      </p>
                    }
                  >
                    <div class="sheet-row">
                      <span class="sheet-key">{t("Budget du mois")}</span>
                      <Meter percent={percentOf(spent(), budget())} warn={100} />
                      <span class="sheet-val">
                        {t("{left} $ restants sur {budget} $", { left: money(Math.max(budget() - spent(), 0)), budget: budget() })}
                      </span>
                    </div>
                  </Show>
                }
              >
                {(q) => (
                  <>
                    <Show when={q().fiveHour}>{(w) => <QuotaRow label="Fenêtre de 5 h" w={w()} />}</Show>
                    <Show when={q().sevenDay}>{(w) => <QuotaRow label="Semaine" w={w()} />}</Show>
                    <Show when={q().status === "rejected"}>
                      <p class="connect-test bad">{t("Quota atteint : les requêtes sont refusées jusqu'à la réinitialisation.")}</p>
                    </Show>
                  </>
                )}
              </Show>
            </section>

            <footer class="sheet-actions">
              <button title={t("Arrête Claude Code et le relance sur la même session")} disabled={!stats()?.sessionId} onClick={() => act({ kind: "restart" })}>
                {t("Redémarrer Claude Code")}
              </button>
              <button title={t("Arrête le processus et repart d'une conversation vide")} onClick={() => act({ kind: "reset" })}>
                {t("Nouvelle session")}
              </button>
            </footer>
          </Show>

          <Show when={tab() === "history"}>
            <section>
              <h4>{t("Coût par jour")}</h4>
              <CostChart />
            </section>
            <section class="history-grid">
              <For each={["project", "model"] as const}>
                {(key) => (
                  <table class="usage-table">
                    <thead>
                      <tr>
                        <th>{key === "project" ? t("Projet") : t("Modèle")}</th>
                        <th>{t("Requêtes")}</th>
                        <th>{t("Jetons")}</th>
                        <th>$</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={totalsBy(usageHistory(), key).slice(0, 8)} fallback={<tr><td colSpan={4} class="muted">{t("Aucune donnée")}</td></tr>}>
                        {(row) => (
                          <tr>
                            <td title={row.name}>{key === "project" ? baseName(row.name) : row.name}</td>
                            <td>{row.requests}</td>
                            <td>{formatTokens(row.tokens)}</td>
                            <td>{money(row.cost)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                )}
              </For>
            </section>
            <p class="muted small">{t("Suivi par Atlas sur cette machine (180 jours), d'après les chiffres de Claude Code.")}</p>
            <footer class="sheet-actions">
              <button disabled={!usageHistory().length} onClick={() => void exportCsv()}>{t("Exporter en CSV")}</button>
              <button disabled={!usageHistory().length} onClick={clearUsageHistory}>{t("Effacer l'historique")}</button>
            </footer>
          </Show>
        </div>
      </div>
    </Show>
  );
}
