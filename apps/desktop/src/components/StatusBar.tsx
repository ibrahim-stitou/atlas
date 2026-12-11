import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { doNotDisturb, toggleCenter, unread } from "../lib/notify";
import { zoomReset } from "../lib/zoom";
import { debugStatus, debugTarget } from "../lib/debug";

const DEBUG_LABELS: Record<string, string> = { starting: "démarrage", running: "en cours", stopped: "en pause", inactive: "" };
import { Bell, BellOff, Sparkles } from "./Icons";
import { listBranches, repo, switchBranch } from "../lib/git";
import { system, type MemoryUsage } from "../lib/ipc";
import { installServer, problemCounts, serverInfo } from "../lib/lsp";
import { contextPercent, quota, setSessionSheetOpen, stats } from "../lib/claude";
import { authStatus, methodText } from "../lib/claudeAccount";
import { t } from "../lib/i18n";
import { formatTokens } from "../lib/claudeLogic";
import { openLintPanel } from "@codemirror/lint";
import { languageName } from "../lib/languages";
import { settings, updateSetting } from "../lib/settings";
import { suggestState } from "../lib/inlineSuggest";
import { promptText, setClaudeVisible, setPalette, showSidebar } from "../lib/ui";
import { activePath, cursor, hasEditorConfig, indentLabel, setEol, setError, tabs, withView, workspace } from "../lib/workspace";
import { openMenu } from "./ContextMenu";
import { lockOf, toggleReadOnly } from "../lib/readOnly";

/** Menu des branches locales ; un clic change de branche. */
export async function branchMenu(e: MouseEvent) {
  const x = e.clientX;
  const y = e.clientY;
  try {
    const current = repo()?.branch;
    const names = await listBranches();
    const fake = { clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} } as MouseEvent;
    openMenu(
      fake,
      names.map((name) => ({
        label: name === current ? `● ${name}` : name,
        disabled: name === current,
        run: () => void switchBranch(name),
      })).concat([
        "separator" as never,
        {
          label: "Nouvelle branche…",
          disabled: false,
          run: () => void promptText("Nom de la nouvelle branche").then((n) => void (n && switchBranch(n, true))),
        },
      ]),
    );
  } catch (err) {
    setError(String(err));
  }
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} Mo`;

export function StatusBar() {
  const [memory, setMemory] = createSignal<MemoryUsage | null>(null);
  onMount(() => {
    const tick = () => system.memoryUsage().then(setMemory).catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    onCleanup(() => clearInterval(id));
  });

  const activeTab = () => tabs.find((t) => t.path === activePath());

  return (
    <footer class="statusbar" classList={{ debugging: debugStatus() !== "inactive" }}>
      <Show when={debugStatus() !== "inactive"}>
        <button class="status-item debug-target" title="Afficher la vue Débogage" onClick={() => showSidebar("debug")}>
          ⬢ {debugTarget()} · {DEBUG_LABELS[debugStatus()]}
        </button>
      </Show>
      <Show when={repo()}>
        {(r) => (
          <>
            <button class="status-item" title="Changer de branche" onClick={(e) => void branchMenu(e)}>
              ⎇ {r().branch ?? "HEAD détachée"}
            </button>
            <button class="status-item" title="Contrôle de code source (Ctrl+Shift+G)" onClick={() => showSidebar("git")}>
              {r().ahead || r().behind ? `↑${r().ahead} ↓${r().behind} · ` : ""}
              {r().files.length} modif.
            </button>
          </>
        )}
      </Show>
      <span>{workspace() ?? "Aucun dossier"}</span>
      <button class="status-item" title="Problèmes (Ctrl+Shift+M)" onClick={() => withView(openLintPanel)}>
        ⊗ {problemCounts().errors} ⚠ {problemCounts().warnings}
      </button>
      <Show when={authStatus()}>
        {(a) => (
          <button
            class="status-item claude-account"
            classList={{ warn: !a().installed || !a().loggedIn }}
            title={
              !a().installed
                ? t("Claude Code n'est pas installé")
                : a().loggedIn
                  ? [t("Claude Code connecté"), methodText(a()), a().email && a().orgName?.includes(a().email!) ? null : a().orgName, a().email].filter(Boolean).join(" · ")
                  : t("Claude Code n'est pas connecté : cliquez pour vous connecter")
            }
            onClick={() => setClaudeVisible(true)}
          >
            ✻ {!a().installed ? t("Claude absent") : a().loggedIn ? methodText(a()) : t("Claude non connecté")}
          </button>
        )}
      </Show>
      <Show when={stats()}>
        {(s) => (
          <button
            class="status-item claude-stats"
            classList={{ high: contextPercent(s()) >= (settings["claude.contextAlert"] || 101) }}
            title={t("Contexte : {used} / {total} jetons ({p} %) · coût de la session : {cost} $ · cliquez pour la fiche Session", {
              used: s().context.toLocaleString(),
              total: s().contextWindow.toLocaleString(),
              p: contextPercent(s()),
              cost: s().cost.toFixed(4),
            })}
            onClick={() => setSessionSheetOpen(true)}
          >
            <span class="ctx-gauge">
              <span style={{ width: `${contextPercent(s())}%` }} />
            </span>
            {formatTokens(s().context)}/{formatTokens(s().contextWindow)} · {s().cost.toFixed(2)} $
            <Show when={quota()?.fiveHour}>{(w) => <span class="quota-chip"> · 5 h {w().percent} %</span>}</Show>
          </button>
        )}
      </Show>
      <span class="spacer" />
      <Show when={activeTab()}>
        {(tab) => (
          <>
            <Show when={lockOf(tab().path)}>
              {(lock) => (
                <button
                  class="status-item readonly-lock"
                  title={lock() === "file" ? t("Fichier en lecture seule sur le disque : cliquer pour le rendre modifiable") : t("Verrouillé dans Lumen : cliquer pour déverrouiller")}
                  onClick={() => toggleReadOnly(tab().path)}
                >
                  🔒 {t("Lecture seule")}
                </button>
              )}
            </Show>
            <button class="status-item" title="Aller à la ligne (Ctrl+G)" onClick={() => setPalette(":")}>
              Ln {cursor().line}, Col {cursor().column}
              {cursor().selected ? ` (${cursor().selected} sélectionnés)` : ""}
            </button>
            <span title={hasEditorConfig(tab().path) ? t("Indentation fixée par .editorconfig") : t("Taille de tabulation (paramètre editor.tabSize)")}>
              {t(indentLabel(tab().path).split(" : ")[0])} : {indentLabel(tab().path).split(" : ")[1]}
            </span>
            <button
              class="status-item"
              title="Fin de ligne : cliquer pour basculer LF / CRLF (appliqué à l'enregistrement)"
              onClick={() => setEol(tab().path, tab().eol === "\n" ? "\r\n" : "\n")}
            >
              {tab().eol === "\n" ? "LF" : "CRLF"}
            </button>
            <span>{languageName(tab().path)}</span>
            <Show when={serverInfo(tab().path)}>
              {(srv) => (
                <button
                  class="lsp-status status-item"
                  classList={{ [srv().status ?? "idle"]: true }}
                  disabled={srv().status !== "missing"}
                  onClick={() => void installServer(srv().name)}
                  title={
                    srv().status === "missing"
                      ? srv().manual
                        ? t("Serveur de langage {name} introuvable. Installation : {how}", { name: srv().name, how: srv().install })
                        : t("Serveur de langage {name} introuvable. Cliquer pour l'installer ({how}).", { name: srv().name, how: srv().install })
                      : srv().status === "installing"
                        ? t("Installation de {name}…", { name: srv().name })
                        : srv().status === "failed"
                          ? t("Le serveur de langage {name} n'a pas démarré :\n{error}", { name: srv().name, error: srv().error ?? "" })
                          : t("Serveur de langage {name} : {state}", {
                              name: srv().name,
                              state: srv().status === "ready" ? t("actif") : srv().status === "stopped" ? t("arrêté") : t("démarrage…"),
                            })
                  }
                >
                  {({ ready: "✓", missing: "✗", installing: "⟳", failed: "⚠", stopped: "○" } as Record<string, string>)[srv().status ?? ""] ?? "…"} {srv().name}
                  <Show when={srv().status === "missing"}> · {srv().manual ? t("Comment l'installer ?") : t("Installer")}</Show>
                </button>
              )}
            </Show>
          </>
        )}
      </Show>
      <Show when={memory()}>
        {(m) => (
          <span
            title={
              `Cœur Lumen : ${mb(m().core)}\n` +
              `Total avec ${m().processes - 1} processus enfants (WebView2, terminaux, Claude…) : ${mb(m().total)}\n` +
              "Mémoire privée (comme le Gestionnaire des tâches) ; RSS hors Windows."
            }
          >
            RAM {mb(m().total)}
          </span>
        )}
      </Show>
      <Show when={activePath()}>
        <button
          class="status-item suggest-status"
          classList={{ off: !settings["editor.inlineSuggest"], loading: suggestState() === "loading", error: suggestState() === "error" }}
          title={
            settings["editor.inlineSuggest"]
              ? suggestState() === "error"
                ? "Suggestions en ligne : erreur (voir les notifications). Cliquer pour désactiver"
                : "Suggestions en ligne de Claude activées (Tab accepte). Cliquer pour désactiver"
              : "Suggestions en ligne désactivées. Cliquer pour activer"
          }
          onClick={() => void updateSetting("editor.inlineSuggest", !settings["editor.inlineSuggest"])}
        >
          <Sparkles size={13} />
        </button>
      </Show>
      <Show when={settings["window.zoom"] !== 1}>
        <button class="status-item" title="Zoom de l'interface : cliquer pour revenir à 100 % (Ctrl+0)" onClick={zoomReset}>
          {Math.round(settings["window.zoom"] * 100)} %
        </button>
      </Show>
      <span class="brand">Powered by Claude</span>
      <button
        class="status-bell"
        classList={{ unread: unread() > 0 }}
        title={doNotDisturb() ? t("Notifications (Ne pas déranger)") : "Notifications"}
        aria-label={`Notifications${unread() ? ` (${unread()} nouvelles)` : ""}`}
        onClick={toggleCenter}
      >
        <Show when={doNotDisturb()} fallback={<Bell size={13} />}>
          <BellOff size={13} />
        </Show>
        <Show when={unread()}>{unread()}</Show>
      </button>
    </footer>
  );
}
