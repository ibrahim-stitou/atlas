// Vue « Débogage » : commandes, pile d'appels, variables, points d'arrêt et console.
import { createEffect, createResource, createSignal, For, on, Show } from "solid-js";
import {
  breakpoints,
  continueExecution,
  currentFrame,
  debugStatus,
  evaluate,
  frames,
  output,
  pauseExecution,
  removeAllBreakpoints,
  scopes,
  selectFrame,
  stepInto,
  stepOut,
  stepOver,
  stopDebugging,
  stopReason,
  toggleBreakpoint,
  breakpointMenu,
  breakpointOptions,
  enabledFilters,
  exceptionFilters,
  toggleExceptionFilter,
  variables,
  type Variable,
} from "../lib/debug";
import { adapterFor } from "../lib/debugLogic";
import { launchConfigs, loadLaunchConfigs, openLaunchJson, selectedConfig, setSelectedConfig, startSelected } from "../lib/launch";
import { baseName, relativeTo } from "../lib/paths";
import { activePath, openFile, workspace } from "../lib/workspace";

function VariableNode(props: { v: Variable; depth: number }) {
  const [open, setOpen] = createSignal(false);
  const [children] = createResource(
    () => open() && props.v.variablesReference,
    (ref) => variables(ref),
  );
  const expandable = () => props.v.variablesReference > 0;
  return (
    <>
      <div
        class="debug-var"
        style={{ "padding-left": `${8 + props.depth * 12}px` }}
        title={props.v.type ? `${props.v.name} : ${props.v.type}` : props.v.name}
        onClick={() => expandable() && setOpen(!open())}
      >
        <span class="debug-twisty">{expandable() ? (open() ? "▾" : "▸") : ""}</span>
        <span class="debug-var-name">{props.v.name}</span>
        <span class="debug-var-value">{props.v.value}</span>
      </div>
      <Show when={open()}>
        <For each={children() ?? []}>{(c) => <VariableNode v={c} depth={props.depth + 1} />}</For>
      </Show>
    </>
  );
}

function ScopeNode(props: { name: string; reference: number; expensive?: boolean }) {
  const [open, setOpen] = createSignal(!props.expensive && props.name !== "Globals");
  const [children] = createResource(
    () => open() && props.reference,
    (ref) => variables(ref),
  );
  return (
    <>
      <div class="debug-scope" onClick={() => setOpen(!open())}>
        <span class="debug-twisty">{open() ? "▾" : "▸"}</span>
        {props.name}
      </div>
      <Show when={open()}>
        <For each={children() ?? []}>{(v) => <VariableNode v={v} depth={1} />}</For>
      </Show>
    </>
  );
}

export function DebugView() {
  const [expr, setExpr] = createSignal("");
  let consoleEl!: HTMLDivElement;
  const rel = (p: string) => relativeTo(workspace(), p);
  const status = debugStatus;
  const config = () => launchConfigs().find((c) => c.name === selectedConfig());
  const canStart = () => status() === "inactive" && (!!config() || !!adapterFor(activePath() ?? ""));
  createEffect(on(workspace, () => void loadLaunchConfigs()));

  createEffect(
    on(
      () => output.length,
      () => queueMicrotask(() => (consoleEl.scrollTop = consoleEl.scrollHeight)),
    ),
  );

  return (
    <div class="debug-view">
      <div class="debug-toolbar">
        <Show
          when={status() !== "inactive"}
          fallback={
            <div class="debug-launch">
              <button class="primary" disabled={!canStart()} title="Lancer la configuration choisie (F5)" onClick={() => void startSelected()}>
                ▶ Déboguer
              </button>
              <select
                title="Configuration de lancement"
                value={selectedConfig() ?? ""}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  if (v === "__lumen_edit__") {
                    e.currentTarget.value = selectedConfig() ?? "";
                    void openLaunchJson();
                  } else setSelectedConfig(v || null);
                }}
              >
                <option value="">Fichier actif{activePath() ? ` (${baseName(activePath()!)})` : ""}</option>
                <For each={launchConfigs()}>{(c) => <option value={c.name}>{c.name}</option>}</For>
                <option value={"__lumen_edit__"}>{launchConfigs().length ? "Modifier launch.json…" : "Ajouter une configuration…"}</option>
              </select>
            </div>
          }
        >
          <Show
            when={status() === "stopped"}
            fallback={
              <button title="Pause (F6)" disabled={status() !== "running"} onClick={() => void pauseExecution()}>
                ❚❚
              </button>
            }
          >
            <button title="Continuer (F5)" onClick={() => void continueExecution()}>
              ▶
            </button>
          </Show>
          <button title="Pas à pas principal (F10)" disabled={status() !== "stopped"} onClick={() => void stepOver()}>
            ⤼
          </button>
          <button title="Pas à pas détaillé (F11)" disabled={status() !== "stopped"} onClick={() => void stepInto()}>
            ⤓
          </button>
          <button title="Pas à pas sortant (Maj+F11)" disabled={status() !== "stopped"} onClick={() => void stepOut()}>
            ⤒
          </button>
          <button title="Arrêter (Maj+F5)" onClick={() => void stopDebugging()}>
            ■
          </button>
        </Show>
      </div>
      <Show when={!activePath() || !adapterFor(activePath()!)}>
        <div class="muted debug-hint">Ouvrez un fichier Python pour le déboguer (debugpy).</div>
      </Show>
      <div class="debug-state muted">
        {{ inactive: "", starting: "Démarrage…", running: "En cours d'exécution", stopped: `En pause${stopReason() ? ` : ${stopReason()}` : ""}` }[status()]}
      </div>

      <Show when={frames().length}>
        <div class="debug-section">Pile d'appels</div>
        <For each={frames()}>
          {(f) => (
            <div
              class="debug-frame"
              classList={{ selected: currentFrame()?.id === f.id, external: !f.path }}
              title={f.path}
              onClick={() => void selectFrame(f)}
            >
              <span>{f.name}</span>
              <span class="muted">
                {f.path ? baseName(f.path) : ""}:{f.line}
              </span>
            </div>
          )}
        </For>
      </Show>

      <Show when={scopes().length}>
        <div class="debug-section">Variables</div>
        <For each={scopes()}>{(s) => <ScopeNode name={s.name} reference={s.variablesReference} expensive={s.expensive} />}</For>
      </Show>

      <div class="debug-section">
        Points d'arrêt
        <span class="spacer" />
        <Show when={Object.keys(breakpoints).length}>
          <button class="icon" title="Tout retirer" onClick={removeAllBreakpoints}>
            ✕
          </button>
        </Show>
      </div>
      <Show when={!Object.keys(breakpoints).length}>
        <div class="muted debug-hint">Cliquez dans la marge de l'éditeur (ou F9) pour en poser un.</div>
      </Show>
      <Show when={exceptionFilters().length}>
        <div class="debug-exceptions">
          <For each={exceptionFilters()}>
            {(f) => (
              <label title="Arrêt sur exception">
                <input type="checkbox" checked={enabledFilters().includes(f.filter)} onChange={() => toggleExceptionFilter(f.filter)} />
                {f.label}
              </label>
            )}
          </For>
        </div>
      </Show>
      <For each={Object.entries(breakpoints)}>
        {([path, lines]) => (
          <For each={lines}>
            {(line) => (
              <>
                <div class="debug-bp" title={path} onClick={() => void openFile(path, { line })}>
                  <span class={`cm-breakpoint${breakpointOptions(path, line)?.logMessage ? " log" : breakpointOptions(path, line) ? " cond" : ""}`} />
                  <span>
                    {rel(path)}:{line}
                  </span>
                  <span class="spacer" />
                  <button class="icon" title="Condition, passages, logpoint…" onClick={(e) => (e.stopPropagation(), breakpointMenu(path, line))}>
                    ✎
                  </button>
                  <button class="icon" title="Retirer" onClick={(e) => (e.stopPropagation(), toggleBreakpoint(path, line))}>
                    ✕
                  </button>
                </div>
                <Show when={breakpointOptions(path, line)}>
                  {(o) => (
                    <div class="debug-bp-opts">
                      {[o().condition && `si ${o().condition}`, o().hitCondition && `passages ${o().hitCondition}`, o().logMessage && `log « ${o().logMessage} »`].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </Show>
              </>
            )}
          </For>
        )}
      </For>

      <div class="debug-section">Console</div>
      <div class="debug-console" ref={consoleEl}>
        <For each={output}>{(o) => <span class={`out-${o.category}`}>{o.text}</span>}</For>
      </div>
      <input
        class="debug-eval"
        placeholder={status() === "stopped" ? "Évaluer une expression (Entrée)" : "Disponible en pause"}
        disabled={status() !== "stopped"}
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
