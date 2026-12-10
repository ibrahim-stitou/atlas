import { type Accessor, createEffect, createRoot, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { notifyInfo } from "../lib/notify";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { term } from "../lib/ipc";
import { settings } from "../lib/settings";
import { activeTheme } from "../lib/theme";
import { newTerminal, setTerminalHeight, setTerminalVisible, TERMINAL, terminalHeight, terminalVisible } from "../lib/ui";
import { Sash } from "./Sash";
import { workspace } from "../lib/workspace";
import { registerTerminal, setCurrentTerminal } from "../lib/terminalBuffer";

// Les sorties arrivent sur un seul canal d'événements ; on les aiguille par identifiant.
// Ce qui arrive avant que la vue soit branchée est mis de côté.
const sinks = new Map<number, (data: string) => void>();
const pending = new Map<number, string[]>();
const exits = new Map<number, (code: number | null) => void>();
let listening: Promise<UnlistenFn[]> | null = null;

function listenOnce() {
  listening ??= Promise.all([
    term.onOutput(({ id, data }) => {
      const sink = sinks.get(id);
      if (sink) sink(data);
      else pending.set(id, [...(pending.get(id) ?? []), data]);
    }),
    term.onExit(({ id, code }) => exits.get(id)?.(code)),
  ]);
  return listening;
}

const css = getComputedStyle(document.documentElement);
const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;

/** Objet stable : `For` réutilise la vue (et donc le shell) tant que la référence ne change pas. */
interface Session {
  key: number;
  title: string;
  exited: Accessor<boolean>;
  setExited: (v: boolean) => void;
}

function TerminalView(props: { session: Session; active: boolean }) {
  let host!: HTMLDivElement;
  let id: number | null = null;
  let disposed = false;
  let focus = () => {};
  // Rempli après les `await` : onCleanup n'a plus de propriétaire à ce moment-là.
  let teardown = () => {};

  onMount(async () => {
    await listenOnce();
    // xterm n'est chargé qu'à l'ouverture du premier terminal.
    const [{ Terminal }, { FitAddon }] = await Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
      import("@xterm/xterm/css/xterm.css"),
    ]);
    if (disposed) return;
    const xterm = new Terminal({
      fontFamily: terminalFont(),
      fontSize: settings["terminal.fontSize"],
      cursorBlink: settings["terminal.cursorBlink"],
      scrollback: 5000,
      theme: {
        background: color("--bg", "#1e2127"),
        foreground: color("--fg", "#abb2bf"),
        cursor: color("--accent", "#d97757"),
        selectionBackground: color("--bg-hover", "#3e4451"),
      },
    });
    const fit = new FitAddon();
    xterm.loadAddon(fit);
    xterm.open(host);
    focus = () => xterm.focus();
    const unregister = registerTerminal(props.session.key, (maxLines) => {
      const buffer = xterm.buffer.active;
      const end = buffer.baseY + buffer.cursorY;
      const lines: string[] = [];
      for (let i = Math.max(0, end - maxLines + 1); i <= end; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
      return lines.join("\n").replace(/\s+$/, "");
    });
    // Taille de police et thème suivis en direct depuis les paramètres.
    const stopFont = createRoot((dispose) => {
      createEffect(
        on(
          activeTheme,
          () =>
            // Après l'application de data-theme, pour relire les bonnes variables CSS.
            queueMicrotask(() => {
              xterm.options.theme = {
                background: color("--bg", "#1e2127"),
                foreground: color("--fg", "#abb2bf"),
                cursor: color("--accent", "#d97757"),
                selectionBackground: color("--bg-hover", "#3e4451"),
              };
            }),
          { defer: true },
        ),
      );
      createEffect(
        on(
          () => [settings["terminal.fontSize"], settings["terminal.fontFamily"], settings["terminal.cursorBlink"]] as const,
          ([px, , blink]) => {
            xterm.options.fontSize = px;
            xterm.options.fontFamily = terminalFont();
            xterm.options.cursorBlink = blink;
            size();
          },
          { defer: true },
        ),
      );
      return dispose;
    });
    const size = () => {
      if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit();
    };
    size();

    try {
      id = await term.spawn(workspace() ?? ".", xterm.cols, xterm.rows);
    } catch (e) {
      xterm.writeln(`\x1b[31mImpossible de lancer le shell : ${e}\x1b[0m`);
      return;
    }
    if (disposed) {
      void term.kill(id);
      return;
    }
    const tid = id;
    sinks.set(tid, (data) => xterm.write(data));
    for (const chunk of pending.get(tid) ?? []) xterm.write(chunk);
    pending.delete(tid);
    exits.set(tid, (code) => {
      xterm.writeln(`\r\n\x1b[2m[processus terminé${code === null ? "" : ` avec le code ${code}`}]\x1b[0m`);
      props.session.setExited(true);
    });

    const input = xterm.onData((data) => void term.write(tid, data).catch(() => {}));
    const resized = xterm.onResize(({ cols, rows }) => void term.resize(tid, cols, rows).catch(() => {}));
    const observer = new ResizeObserver(size);
    observer.observe(host);
    if (props.active) xterm.focus();

    teardown = () => {
      unregister();
      observer.disconnect();
      input.dispose();
      resized.dispose();
      stopFont();
      xterm.dispose();
    };
  });

  createEffect(on(() => props.active && terminalVisible(), (shown) => shown && queueMicrotask(focus)));

  onCleanup(() => {
    disposed = true;
    teardown();
    if (id !== null) {
      sinks.delete(id);
      exits.delete(id);
      void term.kill(id);
    }
  });

  return <div class="terminal-host" ref={host} style={{ display: props.active ? "block" : "none" }} />;
}

const DEFAULT_TERMINAL_FONT = '"Cascadia Code", "JetBrains Mono", Consolas, monospace';
const terminalFont = () => {
  const custom = settings["terminal.fontFamily"].trim();
  return custom ? `${custom}, ${DEFAULT_TERMINAL_FONT}` : DEFAULT_TERMINAL_FONT;
};

export function TerminalPanel() {
  const [sessions, setSessions] = createSignal<Session[]>([]);
  const [active, setActive] = createSignal<number | null>(null);
  let counter = 0;

  const add = () => {
    if (!workspace()) {
      notifyInfo("Ouvrez un dossier avant de lancer un terminal.");
      return;
    }
    const key = ++counter;
    const [exited, setExited] = createSignal(false);
    setSessions((s) => [...s, { key, title: `Terminal ${key}`, exited, setExited }]);
    setActive(key);
  };

  const remove = (key: number) => {
    const list = sessions();
    const i = list.findIndex((s) => s.key === key);
    const next = list.filter((s) => s.key !== key);
    setSessions(next);
    if (active() === key) setActive(next[Math.min(i, next.length - 1)]?.key ?? null);
    if (next.length === 0) setTerminalVisible(false);
  };

  createEffect(() => setCurrentTerminal(active()));

  // Afficher le panneau sans terminal en ouvre un ; « nouveau terminal » en ajoute un.
  createEffect(on(terminalVisible, (shown) => shown && sessions().length === 0 && add()));
  createEffect(on(newTerminal, () => sessions().length > 0 && add(), { defer: true }));

  return (
    <section class="terminal-panel" style={{ display: terminalVisible() ? "flex" : "none", height: `${terminalHeight()}px` }}>
      <Sash panel={TERMINAL} edge="top" size={terminalHeight} setSize={setTerminalHeight} />
      <header class="terminal-tabs">
        <For each={sessions()}>
          {(s) => (
            <div class="terminal-tab" classList={{ active: active() === s.key, exited: s.exited() }} onClick={() => setActive(s.key)}>
              {s.title}
              <button class="tab-close" title="Fermer le terminal" onClick={(e) => (e.stopPropagation(), remove(s.key))}>
                ×
              </button>
            </div>
          )}
        </For>
        <button class="terminal-action" title="Nouveau terminal (Ctrl+Shift+`)" onClick={add}>
          +
        </button>
        <span class="spacer" />
        <button class="terminal-action" title="Masquer le panneau (Ctrl+J)" onClick={() => setTerminalVisible(false)}>
          ⌄
        </button>
      </header>
      <div class="terminal-body">
        <For each={sessions()}>
          {(s) => (
            <TerminalView session={s} active={active() === s.key} />
          )}
        </For>
        <Show when={sessions().length === 0}>
          <div class="hint terminal-empty">Aucun terminal.</div>
        </Show>
      </div>
    </section>
  );
}
