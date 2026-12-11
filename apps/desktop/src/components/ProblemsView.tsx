// Onglet « Problèmes » : tous les diagnostics (serveurs de langage, tâches, tests), groupés
// par fichier, avec filtres et « Corriger avec Claude » sur chaque ligne.
import { createMemo, createSignal, For, Show } from "solid-js";
import { diagnosticPrompt } from "../lib/claudeLogic";
import { t } from "../lib/i18n";
import { diagnostics } from "../lib/lsp";
import { relativeTo } from "../lib/paths";
import { groupProblems, severityOf, type Diag } from "../lib/problemsLogic";
import { askClaude } from "../lib/ui";
import { activePath, openFile, workspace } from "../lib/workspace";

const ICON: Record<number, string> = { 1: "⊗", 2: "⚠", 3: "ℹ", 4: "ℹ" };
const CLASS: Record<number, string> = { 1: "error", 2: "warning", 3: "info", 4: "info" };

const [errors, setErrors] = createSignal(true);
const [warnings, setWarnings] = createSignal(true);
const [infos, setInfos] = createSignal(true);
const [text, setText] = createSignal("");
const [activeOnly, setActiveOnly] = createSignal(false);
const [collapsed, setCollapsed] = createSignal<Set<string>>(new Set());

/** Chemin à ouvrir : les clés des diagnostics utilisent « / », on reprend le séparateur du dossier. */
const native = (path: string) => (workspace()?.includes("\\") ? path.replace(/\//g, "\\") : path);

export function ProblemsView() {
  const rel = (p: string) => relativeTo(workspace(), p);
  const groups = createMemo(() =>
    groupProblems(diagnostics, { errors: errors(), warnings: warnings(), infos: infos(), text: text(), only: activeOnly() ? activePath() : null }, rel),
  );
  const total = () => groups().reduce((n, g) => n + g.items.length, 0);
  const toggle = (path: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  const open = (path: string, d: Diag) => void openFile(native(path), { line: d.range.start.line + 1, column: d.range.start.character });
  const fix = (path: string, d: Diag) =>
    askClaude(diagnosticPrompt(rel(path), d.range.start.line + 1, d.message, [d.source, d.code].filter((x) => x !== undefined && x !== "").join(" ") || undefined), true);

  return (
    <div class="problems-view">
      <div class="problems-filters">
        <input class="problems-search" placeholder={t("Filtrer (texte, fichier, source)")} value={text()} onInput={(e) => setText(e.currentTarget.value)} spellcheck={false} />
        <button class="problems-toggle error" classList={{ on: errors() }} aria-pressed={errors()} onClick={() => setErrors(!errors())} title={t("Erreurs")}>
          ⊗
        </button>
        <button class="problems-toggle warning" classList={{ on: warnings() }} aria-pressed={warnings()} onClick={() => setWarnings(!warnings())} title={t("Avertissements")}>
          ⚠
        </button>
        <button class="problems-toggle info" classList={{ on: infos() }} aria-pressed={infos()} onClick={() => setInfos(!infos())} title={t("Informations")}>
          ℹ
        </button>
        <button class="problems-toggle" classList={{ on: activeOnly() }} aria-pressed={activeOnly()} onClick={() => setActiveOnly(!activeOnly())} title={t("Fichier actif seulement")}>
          {t("Fichier actif")}
        </button>
        <span class="spacer" />
        <span class="hint">{t("{n} problème(s)", { n: total() })}</span>
      </div>
      <div class="problems-list">
        <Show when={groups().length} fallback={<div class="hint problems-empty">{t("Aucun problème.")}</div>}>
          <For each={groups()}>
            {(g) => (
              <div class="problems-file">
                <div class="problems-file-row" onClick={() => toggle(g.path)}>
                  <span class="chevron">{collapsed().has(g.path) ? "›" : "⌄"}</span>
                  <span class="problems-file-name">{rel(g.path).split("/").pop()}</span>
                  <span class="problems-file-dir">{rel(g.path).split("/").slice(0, -1).join("/")}</span>
                  <span class="problems-count">{g.items.length}</span>
                </div>
                <Show when={!collapsed().has(g.path)}>
                  <For each={g.items}>
                    {(d) => (
                      <div class="problems-item" onClick={() => open(g.path, d)} title={d.message}>
                        <span class={`problems-icon ${CLASS[severityOf(d)] ?? "info"}`}>{ICON[severityOf(d)] ?? "ℹ"}</span>
                        <span class="problems-message">{d.message.split("\n")[0]}</span>
                        <span class="problems-source">
                          {[d.source, d.code].filter((x) => x !== undefined && x !== "").join(" ")} [{d.range.start.line + 1}, {d.range.start.character + 1}]
                        </span>
                        <button
                          class="problems-fix"
                          title={t("Corriger avec Claude")}
                          onClick={(e) => {
                            e.stopPropagation();
                            fix(g.path, d);
                          }}
                        >
                          {t("Corriger avec Claude")}
                        </button>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}
