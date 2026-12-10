// Explorateur de tests : fichiers et tests découverts, lancement, débogage, résultats.
import { createEffect, createSignal, For, on, Show } from "solid-js";
import {
  coverageShown,
  debugTest,
  discovering,
  discoverTests,
  frameworks,
  openTest,
  outcomes,
  runTests,
  type TestFile,
  testFiles,
  testKey,
  toggleCoverage,
} from "../lib/tests";
import type { TestCase } from "../lib/testLogic";
import { sidebarView, sidebarVisible } from "../lib/ui";
import { workspace } from "../lib/workspace";
import { t as tx } from "../lib/i18n";
import { Bug, ChevronDown, ChevronRight, Play, RefreshCw } from "./Icons";

const ICON = { size: 14, "stroke-width": 1.75 };

export function TestsView() {
  const [collapsed, setCollapsed] = createSignal(new Set<string>());
  const [open, setOpen] = createSignal<string | null>(null);
  const visible = () => sidebarVisible() && sidebarView() === "tests";
  let loadedFor: string | null = null;
  createEffect(
    on([visible, workspace], ([v, root]) => {
      if (v && root && loadedFor !== root) {
        loadedFor = root;
        void discoverTests();
      }
    }),
  );

  const toggle = (path: string) => {
    const next = new Set(collapsed());
    next.has(path) ? next.delete(path) : next.add(path);
    setCollapsed(next);
  };
  const status = (f: TestFile, t: TestCase) => outcomes[testKey(f.path, t.name)]?.status ?? "none";
  const fileStatus = (f: TestFile) => {
    const all = f.tests.map((t) => status(f, t));
    if (all.includes("running")) return "running";
    if (all.includes("failed")) return "failed";
    return all.length && all.every((s) => s === "passed" || s === "skipped") ? "passed" : "none";
  };
  const counts = () => {
    let passed = 0, failed = 0, total = 0;
    for (const f of testFiles())
      for (const t of f.tests) {
        total++;
        const s = status(f, t);
        if (s === "passed") passed++;
        else if (s === "failed") failed++;
      }
    return { passed, failed, total };
  };

  return (
    <div class="tests-view">
      <div class="sidebar-header">
        <span>{tx("Tests")}</span>
        <div class="sidebar-actions">
          <button title={tx("Lancer tous les tests")} onClick={() => void runTests()}>
            <Play {...ICON} />
          </button>
          <button classList={{ active: coverageShown() }} title={tx("Couverture de code (lance les tests avec couverture la première fois)")} onClick={toggleCoverage}>
            %
          </button>
          <button title={tx("Relire les tests")} onClick={() => void discoverTests()}>
            <RefreshCw {...ICON} />
          </button>
        </div>
      </div>
      <Show when={workspace()} fallback={<p class="empty">{tx("Ouvrez un dossier.")}</p>}>
        <Show when={frameworks().length} fallback={<p class="empty">{discovering() ? tx("Recherche des tests…") : tx("Aucun framework de test détecté (vitest, jest, pytest, PHPUnit, Pest, cargo).")}</p>}>
          <p class="tests-summary">
            {frameworks().join(", ")} · {tx(counts().total > 1 ? "{n} tests" : "{n} test", { n: counts().total })}
            <Show when={counts().passed + counts().failed}>
              {" "}· <span class="passed">{tx(counts().passed > 1 ? "{n} réussis" : "{n} réussi", { n: counts().passed })}</span>
              <Show when={counts().failed}>
                {" "}· <span class="failed">{tx("{n} en échec", { n: counts().failed })}</span>
              </Show>
            </Show>
          </p>
          <ul class="tests-tree">
            <For each={testFiles()}>
              {(f) => (
                <li>
                  <div class="tests-row file" onClick={() => toggle(f.path)} title={f.rel}>
                    {collapsed().has(f.path) ? <ChevronRight {...ICON} /> : <ChevronDown {...ICON} />}
                    <span class={`test-status ${fileStatus(f)}`} />
                    <span class="tests-name">{f.rel}</span>
                    <button class="tests-action" title={tx("Lancer les tests du fichier")} onClick={(e) => (e.stopPropagation(), void runTests({ file: f }))}>
                      <Play {...ICON} />
                    </button>
                  </div>
                  <Show when={!collapsed().has(f.path)}>
                    <ul>
                      <For each={f.tests}>
                        {(t) => {
                          const key = () => testKey(f.path, t.name);
                          const o = () => outcomes[key()];
                          return (
                            <li>
                              <div class="tests-row test" onClick={() => (openTest(f, t), setOpen(open() === key() ? null : key()))}>
                                <span class={`test-status ${status(f, t)}`} />
                                <span class="tests-name">
                                  <Show when={t.suites.length}>
                                    <span class="tests-suites">{t.suites.join(" › ")} › </span>
                                  </Show>
                                  {t.name}
                                </span>
                                <Show when={o()?.duration !== undefined}>
                                  <span class="tests-duration">{o()!.duration} ms</span>
                                </Show>
                                <button class="tests-action" title={tx("Déboguer le test")} onClick={(e) => (e.stopPropagation(), debugTest(f, t))}>
                                  <Bug {...ICON} />
                                </button>
                                <button class="tests-action" title={tx("Lancer le test")} onClick={(e) => (e.stopPropagation(), void runTests({ file: f, test: t }))}>
                                  <Play {...ICON} />
                                </button>
                              </div>
                              <Show when={o()?.status === "failed" && o()?.message && open() === key()}>
                                <pre class="tests-message">{o()!.message}</pre>
                              </Show>
                            </li>
                          );
                        }}
                      </For>
                    </ul>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  );
}
