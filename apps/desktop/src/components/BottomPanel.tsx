// Panneau du bas à onglets : Terminal, Problèmes, Sortie, Console de débogage.
// Les onglets masqués restent montés (terminaux et défilement conservés).
import { createEffect, createSignal, For, on, Show } from "solid-js";
import ChevronDown from "lucide-solid/icons/chevron-down";
import { Sash } from "./Sash";
import { TerminalPanel } from "./TerminalPanel";
import { ProblemsView } from "./ProblemsView";
import { todoCount, TodoView } from "./TodoView";
import { ports, PortsView } from "./PortsView";
import { evaluate, debugStatus, output } from "../lib/debug";
import { t } from "../lib/i18n";
import { problemCounts } from "../lib/lsp";
import { clearOutput, outputChannel, outputChannels, setOutputChannel } from "../lib/output";
import { panelTab, setPanelTab, setTerminalHeight, setTerminalVisible, TERMINAL, terminalHeight, terminalVisible, type PanelTab } from "../lib/ui";

const TABS: { id: PanelTab; label: string; keys?: string }[] = [
  { id: "terminal", label: "Terminal", keys: "Ctrl+J" },
  { id: "problems", label: "Problèmes", keys: "Ctrl+Shift+M" },
  { id: "output", label: "Sortie" },
  { id: "debug", label: "Console de débogage", keys: "Ctrl+Shift+Y" },
  { id: "todo", label: "TODO" },
  { id: "ports", label: "Ports" },
];

export function BottomPanel() {
  const show = (id: PanelTab) => (panelTab() === id ? "flex" : "none");
  return (
    <section class="terminal-panel" style={{ display: terminalVisible() ? "flex" : "none", height: `${terminalHeight()}px` }}>
      <Sash panel={TERMINAL} edge="top" size={terminalHeight} setSize={setTerminalHeight} />
      <header class="panel-tabs" role="tablist">
        <For each={TABS}>
          {(tab) => (
            <button
              class="panel-tab"
              role="tab"
              aria-selected={panelTab() === tab.id}
              classList={{ active: panelTab() === tab.id }}
              title={tab.keys ? `${t(tab.label)} (${tab.keys})` : t(tab.label)}
              onClick={() => setPanelTab(tab.id)}
            >
              {t(tab.label)}
              <Show when={tab.id === "problems" && problemCounts().errors + problemCounts().warnings > 0}>
                <span class="panel-badge">{problemCounts().errors + problemCounts().warnings}</span>
              </Show>
              <Show when={tab.id === "ports" && ports().length > 0}>
                <span class="panel-badge">{ports().length}</span>
              </Show>
              <Show when={tab.id === "todo" && todoCount() > 0}>
                <span class="panel-badge muted">{todoCount()}</span>
              </Show>
            </button>
          )}
        </For>
        <span class="spacer" />
        <button class="terminal-action" title={t("Masquer le panneau (Ctrl+J)")} onClick={() => setTerminalVisible(false)}>
          <ChevronDown size={14} />
        </button>
      </header>
      <div class="panel-body" style={{ display: show("terminal") }}>
        <TerminalPanel />
      </div>
      <div class="panel-body" style={{ display: show("problems") }}>
        <ProblemsView />
      </div>
      <div class="panel-body" style={{ display: show("output") }}>
        <OutputView />
      </div>
      <div class="panel-body" style={{ display: show("ports") }}>
        <PortsView />
      </div>
      <div class="panel-body" style={{ display: show("todo") }}>
        <TodoView />
      </div>
      <div class="panel-body" style={{ display: show("debug") }}>
        <DebugConsole />
      </div>
    </section>
  );
}

function OutputView() {
  let box!: HTMLPreElement;
  const channels = () => Object.keys(outputChannels).sort();
  const lines = () => (outputChannel() ? (outputChannels[outputChannel()!] ?? []) : []);
  createEffect(on(() => lines().length, () => queueMicrotask(() => (box.scrollTop = box.scrollHeight))));
  return (
    <div class="output-view">
      <div class="output-bar">
        <select value={outputChannel() ?? ""} onChange={(e) => setOutputChannel(e.currentTarget.value || null)} disabled={!channels().length}>
          <Show when={!channels().length}>
            <option value="">{t("Aucun canal")}</option>
          </Show>
          <For each={channels()}>{(c) => <option value={c}>{c}</option>}</For>
        </select>
        <button class="terminal-action" title={t("Effacer")} disabled={!outputChannel()} onClick={() => outputChannel() && clearOutput(outputChannel()!)}>
          ⌫
        </button>
      </div>
      <pre class="output-text" ref={box}>
        {lines().join("\n")}
      </pre>
    </div>
  );
}

function DebugConsole() {
  let box!: HTMLDivElement;
  const [expr, setExpr] = createSignal("");
  createEffect(on(() => output.length, () => queueMicrotask(() => (box.scrollTop = box.scrollHeight))));
  return (
    <div class="output-view">
      <div class="debug-console" ref={box}>
        <For each={output}>{(o) => <span class={`out-${o.category}`}>{o.text}</span>}</For>
      </div>
      <input
        class="debug-eval"
        placeholder={debugStatus() === "stopped" ? t("Évaluer une expression (Entrée)") : t("Disponible en pause")}
        disabled={debugStatus() !== "stopped"}
        value={expr()}
        onInput={(e) => setExpr(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !expr().trim()) return;
          void evaluate(expr().trim());
          setExpr("");
        }}
      />
    </div>
  );
}
