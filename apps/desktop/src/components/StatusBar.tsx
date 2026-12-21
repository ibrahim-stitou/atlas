import { RunWidget } from "./RunWidget";
import { customTitleBar } from "./TitleBar";
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { extensionStatus } from "../lib/extensionApi";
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
import { promptText, setClaudeVisible, setPalette, setSettingsView, showSidebar } from "../lib/ui";
import { activePath, cursor, hasEditorConfig, indentLabel, setEol, setError, tabs, withView, workspace } from "../lib/workspace";
import { openMenu } from "./ContextMenu";
import { lockOf, toggleReadOnly } from "../lib/readOnly";
import { showRecent } from "../lib/project";
import { jobs } from "../lib/progress";
import { progressSummary } from "../lib/progressLogic";

/** Éléments qu'on peut masquer (clic droit sur la barre d'état). */
const STATUS_ITEMS = [
  { id: "branch", label: "Branche Git" },
  { id: "changes", label: "Modifications Git" },
  { id: "folder", label: "Dossier ouvert" },
  { id: "progress", label: "Travaux en cours" },
  { id: "problems", label: "Problèmes" },
  { id: "claudeAccount", label: "Compte Claude" },
  { id: "claudeStats", label: "Contexte et coût Claude" },
  { id: "cursor", label: "Position du curseur" },
  { id: "indent", label: "Indentation" },
  { id: "eol", label: "Fin de ligne" },
  { id: "language", label: "Langage" },
  { id: "lsp", label: "Serveur de langage" },
  { id: "memory", label: "Mémoire" },
  { id: "suggest", label: "Suggestions en ligne" },
  { id: "brand", label: "Powered by Claude" },
] as const;
type StatusItemId = (typeof STATUS_ITEMS)[number]["id"];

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
  const shown = (id: StatusItemId) => !settings["workbench.statusBar.hidden"].includes(id);
  const toggleItem = (id: StatusItemId) => {
    const hidden = settings["workbench.statusBar.hidden"];
    void updateSetting("workbench.statusBar.hidden", hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id]);
  };
  const itemsMenu = (e: MouseEvent) =>
    openMenu(e, [
      ...STATUS_ITEMS.map((item) => ({ label: `${shown(item.id) ? "✓" : "  "}  ${t(item.label)}`, run: () => toggleItem(item.id) })),
      "separator" as const,
      { label: t("Tout afficher"), run: () => void updateSetting("workbench.statusBar.hidden", []), disabled: !settings["workbench.statusBar.hidden"].length },
    ]);

  return (
    <footer class="statusbar" tabIndex={-1} data-focus-self aria-label={t("Barre d'état")} classList={{ debugging: debugStatus() !== "inactive" }} onContextMenu={itemsMenu}>
      {/* Sans barre de titre d'Atlas (macOS, Linux, cadre natif) : le bouton Exécuter vit ici. */}
      <Show when={!customTitleBar()}>
        <RunWidget />
      </Show>
      <Show when={debugStatus() !== "inactive"}>
        <button class="status-item debug-target" title="Afficher la vue Débogage" onClick={() => showSidebar("debug")}>
          ⬢ {debugTarget()} · {DEBUG_LABELS[debugStatus()]}
        </button>
      </Show>
      <Show when={repo()}>
        {(r) => (
          <>
            <Show when={shown("branch")}>
              <button class="status-item" title="Changer de branche" onClick={(e) => void branchMenu(e)}>
                ⎇ {r().branch ?? "HEAD détachée"}
              </button>
            </Show>
            <Show when={shown("changes")}>
              <button class="status-item" title="Contrôle de code source (Ctrl+Shift+G)" onClick={() => showSidebar("git")}>
                {r().ahead || r().behind ? `↑${r().ahead} ↓${r().behind} · ` : ""}
                {t("{n} modif.", { n: r().files.length })}
              </button>
            </Show>
          </>
        )}
      </Show>
      <Show when={shown("folder")}>
        <button class="status-item status-folder" title={`${workspace() ?? ""}\n${t("Projets récents (Ctrl+R)")}`} onClick={() => void showRecent()}>
          {/* Marque LTR : avec direction: rtl (ellipse à gauche), un chemin qui commence par « / » resterait lisible. */}
          {"‎" + (workspace() ?? "Aucun dossier")}
        </button>
      </Show>
      <Show when={shown("progress") && progressSummary(jobs())}>
        {(p) => (
          <span class="status-item status-progress" title={p().detail}>
            <span class="spin">⟳</span> {p().label}
          </span>
        )}
      </Show>
      <Show when={shown("problems")}>
        <button class="status-item" title="Problèmes (Ctrl+Shift+M)" onClick={() => withView(openLintPanel)}>
          ⊗ {problemCounts().errors} ⚠ {problemCounts().warnings}
        </button>
      </Show>
      <Show when={shown("claudeAccount") && authStatus()}>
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
      <Show when={shown("claudeStats") && stats()}>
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
      {/* Texte des extensions avec code (`window.set-status`). */}
      <For each={extensionStatus()}>
        {(s) => (
          <span class="status-item ext-status" title={s.tooltip ?? s.extension}>
            {s.text}
          </span>
        )}
      </For>
      <span class="spacer" />
      <Show when={activeTab()?.viewer}>
        {(v) => <span class="status-item">{v().kind === "binary" ? t("Fichier binaire") : v().mime}</span>}
      </Show>
      <Show when={activeTab()?.viewer ? undefined : activeTab()}>
        {(tab) => (
          <>
            <Show when={lockOf(tab().path)}>
              {(lock) => (
                <button
                  class="status-item readonly-lock"
                  title={lock() === "file" ? t("Fichier en lecture seule sur le disque : cliquer pour le rendre modifiable") : t("Verrouillé dans Atlas : cliquer pour déverrouiller")}
                  onClick={() => toggleReadOnly(tab().path)}
                >
                  🔒 {t("Lecture seule")}
                </button>
              )}
            </Show>
            <Show when={shown("cursor")}>
              <button class="status-item" title="Aller à la ligne (Ctrl+G)" onClick={() => setPalette(":")}>
                Ln {cursor().line}, Col {cursor().column}
                {cursor().selected ? ` (${cursor().selected} sélectionnés)` : ""}
              </button>
            </Show>
            <Show when={shown("indent")}>
              <button
                class="status-item"
                title={(hasEditorConfig(tab().path) ? t("Indentation fixée par .editorconfig") : t("Taille de tabulation (paramètre editor.tabSize)")) + "\n" + t("Cliquer pour ouvrir les paramètres de l'éditeur")}
                onClick={() => setSettingsView({ query: "editor.tabSize" })}
              >
                {t(indentLabel(tab().path).split(" : ")[0])} : {indentLabel(tab().path).split(" : ")[1]}
              </button>
            </Show>
            <Show when={shown("eol")}>
              <button
                class="status-item"
                title="Fin de ligne : cliquer pour basculer LF / CRLF (appliqué à l'enregistrement)"
                onClick={() => setEol(tab().path, tab().eol === "\n" ? "\r\n" : "\n")}
              >
                {tab().eol === "\n" ? "LF" : "CRLF"}
              </button>
            </Show>
            <Show when={shown("language")}>
              <span>{languageName(tab().path)}</span>
            </Show>
            <Show when={shown("lsp") && serverInfo(tab().path)}>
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
      <Show when={shown("memory") && memory()}>
        {(m) => (
          <span
            title={
              `Cœur Atlas : ${mb(m().core)}\n` +
              `Total avec ${m().processes - 1} processus enfants (WebView2, terminaux, Claude…) : ${mb(m().total)}\n` +
              "Mémoire privée (comme le Gestionnaire des tâches) ; RSS hors Windows."
            }
          >
            RAM {mb(m().total)}
          </span>
        )}
      </Show>
      <Show when={shown("suggest") && activePath()}>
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
      <Show when={shown("brand")}>
        <span class="brand">Powered by Claude</span>
      </Show>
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
