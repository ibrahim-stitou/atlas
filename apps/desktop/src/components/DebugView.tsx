// Vue « Débogage » : commandes, pile d'appels, variables, points d'arrêt et console.
import { createEffect, createResource, createSignal, For, on, Show } from "solid-js";
import {
  breakpoints,
  continueExecution,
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
  addWatch,
  currentFrame,
  editWatch,
  evaluateQuiet,
  removeWatch,
  setVariableValue,
  variablesVersion,
  watches,
  breakpointMenu,
  breakpointOptions,
  enabledFilters,
  exceptionFilters,
  toggleExceptionFilter,
  variables,
  type Variable,
} from "../lib/debug";
import { adapterFor } from "../lib/debugLogic";
import { notifyError } from "../lib/notify";
import { launchConfigs, loadLaunchConfigs, openLaunchJson, selectedConfig, setSelectedConfig, startSelected } from "../lib/launch";
import { baseName, relativeTo } from "../lib/paths";
import { activePath, openFile, workspace } from "../lib/workspace";

function VariableNode(props: { v: Variable & { evaluateName?: string }; depth: number; parent?: number }) {
  const [open, setOpen] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const [children] = createResource(
    () => open() && ([props.v.variablesReference, variablesVersion()] as const),
    ([ref]) => variables(ref),
  );
  const commit = async (value: string) => {
    setEditing(false);
    if (props.parent == null || value === props.v.value) return;
    await setVariableValue(props.parent, props.v.name, value, props.v.evaluateName).catch((e) => notifyError(`Modification impossible : ${e instanceof Error ? e.message : e}`));
  };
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
        <Show
          when={editing()}
          fallback={
            <span class="debug-var-value" title={props.parent != null ? "Double-clic pour modifier" : undefined} onDblClick={(e) => (e.stopPropagation(), props.parent != null && setEditing(true))}>
              {props.v.value}
            </span>
          }
        >
          <input
            class="debug-var-edit"
            value={props.v.value}
            ref={(el) => queueMicrotask(() => (el.focus(), el.select()))}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void commit(e.currentTarget.value);
              else if (e.key === "Escape") setEditing(false);
            }}
            onBlur={() => setEditing(false)}
          />
        </Show>
      </div>
      <Show when={open()}>
        <For each={children() ?? []}>{(c) => <VariableNode v={c} depth={props.depth + 1} parent={props.v.variablesReference} />}</For>
      </Show>
    </>
  );
}

function ScopeNode(props: { name: string; reference: number; expensive?: boolean }) {
  const [open, setOpen] = createSignal(!props.expensive && props.name !== "Globals");
  const [children] = createResource(
    () => open() && ([props.reference, variablesVersion()] as const),
    ([ref]) => variables(ref),
  );
  return (
    <>
      <div class="debug-scope" onClick={() => setOpen(!open())}>
        <span class="debug-twisty">{open() ? "▾" : "▸"}</span>
        {props.name}
      </div>
      <Show when={open()}>
        <For each={children() ?? []}>{(v) => <VariableNode v={v} depth={1} parent={props.reference} />}</For>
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
  const [watchValues] = createResource(
    () => status() === "stopped" && ([watches(), currentFrame()?.id, variablesVersion()] as const),
    ([list]) => Promise.all(list.map((w) => evaluateQuiet(w))),
  );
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

      <div class="debug-section">
        Expressions surveillées
        <span class="spacer" />
        <button class="icon" title="Ajouter une expression" onClick={() => void addWatch()}>
          +
        </button>
      </div>
      <For each={watches()}>
        {(expr, i) => (
          <div class="debug-watch" title="Double-clic pour modifier" onDblClick={() => void editWatch(i())}>
            <Show
              when={watchValues()?.[i()]}
              fallback={
                <div class="debug-var" style={{ "padding-left": "8px" }}>
                  <span class="debug-twisty" />
                  <span class="debug-var-name">{expr}</span>
                  <span class="debug-var-value muted">{status() === "stopped" ? "…" : "non disponible"}</span>
                </div>
              }
            >
              {(v) => (
                <div class={v().error ? "debug-watch-error" : undefined}>
                  <VariableNode v={{ name: expr, value: v().result, type: v().type, variablesReference: v().variablesReference }} depth={0} />
                </div>
              )}
            </Show>
            <button class="icon debug-watch-remove" title="Retirer" onClick={(e) => (e.stopPropagation(), removeWatch(i()))}>
              ✕
            </button>
          </div>
        )}
      </For>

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
