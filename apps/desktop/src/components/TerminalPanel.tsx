import { createEffect, createRoot, For, on, onCleanup, onMount, Show } from "solid-js";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { fs, term } from "../lib/ipc";
import { notifyError } from "../lib/notify";
import { absoluteFrom } from "../lib/paths";
import { settings } from "../lib/settings";
import { findLinks } from "../lib/taskLogic";
import { registerTerminal, setCurrentTerminal } from "../lib/terminalBuffer";
import {
  activeGroup,
  closeGroup,
  closePane,
  focusedPane,
  type Group,
  groups,
  groupTitle,
  loadProfiles,
  openProfile,
  type Pane,
  searchers,
  searchOpen,
  setActiveGroup,
  setSearchOpen,
} from "../lib/terminals";
import { activeTheme } from "../lib/theme";
import { promptText, setTerminalHeight, setTerminalVisible, TERMINAL, terminalHeight, terminalVisible } from "../lib/ui";
import { openFile, workspace } from "../lib/workspace";
import { openMenu } from "./ContextMenu";
import { Sash } from "./Sash";
import ChevronDown from "lucide-solid/icons/chevron-down";
import Columns2 from "lucide-solid/icons/columns-2";
import Search from "lucide-solid/icons/search";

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
const xtermTheme = () => ({
  background: color("--bg", "#1e2127"),
  foreground: color("--fg", "#abb2bf"),
  cursor: color("--accent", "#d97757"),
  selectionBackground: color("--bg-hover", "#3e4451"),
});

function TerminalView(props: { pane: Pane; visible: boolean; focused: boolean; onFocus: () => void }) {
  let host!: HTMLDivElement;
  let id: number | null = null;
  let disposed = false;
  let focus = () => {};
  // Rempli après les `await` : onCleanup n'a plus de propriétaire à ce moment-là.
  let teardown = () => {};
  const spec = props.pane.spec;
  const cwd = spec.cwd ?? workspace() ?? ".";

  onMount(async () => {
    await listenOnce();
    // xterm n'est chargé qu'à l'ouverture du premier terminal.
    const [{ Terminal }, { FitAddon }, { SearchAddon }] = await Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
      import("@xterm/addon-search"),
      import("@xterm/xterm/css/xterm.css"),
    ]);
    if (disposed) return;
    const xterm = new Terminal({
      fontFamily: terminalFont(),
      fontSize: settings["terminal.fontSize"],
      cursorBlink: settings["terminal.cursorBlink"],
      scrollback: 5000,
      allowProposedApi: true,
      theme: xtermTheme(),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    xterm.loadAddon(fit);
    xterm.loadAddon(search);
    xterm.open(host);
    focus = () => xterm.focus();

    searchers.set(props.pane.key, {
      find: (q, back) => {
        const opts = { decorations: { matchOverviewRuler: "#888", activeMatchColorOverviewRuler: "#d97757", activeMatchBackground: "#d9775766", matchBackground: "#88888844" } };
        return back ? search.findPrevious(q, opts) : search.findNext(q, opts);
      },
      clear: () => search.clearDecorations(),
      focus: () => xterm.focus(),
    });

    // Ctrl+F ouvre la recherche ; Ctrl+C copie quand du texte est sélectionné, sinon interrompt.
    xterm.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyF") {
        e.preventDefault();
        setSearchOpen(true);
        queueMicrotask(() => document.querySelector<HTMLInputElement>(".terminal-search input")?.select());
        return false;
      }
      if (e.ctrlKey && !e.shiftKey && e.code === "KeyC" && xterm.hasSelection()) {
        void navigator.clipboard.writeText(xterm.getSelection());
        xterm.clearSelection();
        return false;
      }
      return true;
    });

    // Liens : adresses web vers le navigateur, fichier:ligne vers l'éditeur (Ctrl+clic).
    const links = xterm.registerLinkProvider({
      provideLinks(y, callback) {
        const text = xterm.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
        const found = findLinks(text);
        if (!found.length) return callback(undefined);
        callback(
          found.map((l) => ({
            text: l.text,
            range: { start: { x: l.start + 1, y }, end: { x: l.end, y } },
            decorations: { underline: true, pointerCursor: true },
            activate: (event: MouseEvent) => {
              if (!event.ctrlKey && !event.metaKey) return;
              if (l.kind === "url") fs.openExternal(l.text).catch((e) => notifyError(String(e)));
              else
                void openFile(absoluteFrom(cwd, l.path!), l.line ? { line: l.line, column: Math.max(0, (l.column ?? 1) - 1) } : undefined).catch(() =>
                  notifyError(`Fichier introuvable : ${l.path}`),
                );
            },
            hover: (event: MouseEvent) => {
              (event.target as HTMLElement).title = l.kind === "url" ? "Ctrl+clic : ouvrir dans le navigateur" : "Ctrl+clic : ouvrir dans l'éditeur";
            },
          })),
        );
      },
    });

    const unregister = registerTerminal(props.pane.key, (maxLines) => {
      const buffer = xterm.buffer.active;
      const end = buffer.baseY + buffer.cursorY;
      const lines: string[] = [];
      for (let i = Math.max(0, end - maxLines + 1); i <= end; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
      return lines.join("\n").replace(/\s+$/, "");
    });
    // Taille de police et thème suivis en direct depuis les paramètres.
    const stopFont = createRoot((dispose) => {
      createEffect(
        // Après l'application de data-theme, pour relire les bonnes variables CSS.
        on(activeTheme, () => queueMicrotask(() => (xterm.options.theme = xtermTheme())), { defer: true }),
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
      id = await term.spawn(cwd, xterm.cols, xterm.rows, spec.shell);
    } catch (e) {
      xterm.writeln(`\x1b[31mImpossible de lancer le shell : ${e}\x1b[0m`);
      props.pane.setExited(true);
      spec.onExit?.(null);
      return;
    }
    if (disposed) {
      void term.kill(id);
      return;
    }
    const tid = id;
    const sink = (data: string) => {
      xterm.write(data);
      spec.onOutput?.(data);
    };
    sinks.set(tid, sink);
    for (const chunk of pending.get(tid) ?? []) sink(chunk);
    pending.delete(tid);
    exits.set(tid, (code) => {
      xterm.writeln(`\r\n\x1b[2m[processus terminé${code === null ? "" : ` avec le code ${code}`}]\x1b[0m`);
      props.pane.setExited(true);
      spec.onExit?.(code);
    });

    const input = xterm.onData((data) => void term.write(tid, data).catch(() => {}));
    const resized = xterm.onResize(({ cols, rows }) => void term.resize(tid, cols, rows).catch(() => {}));
    const titled = xterm.onTitleChange((t) => t.trim() && !spec.title && props.pane.setTitle(t.trim().slice(0, 40)));
    const observer = new ResizeObserver(size);
    observer.observe(host);
    if (props.focused) xterm.focus();

    teardown = () => {
      unregister();
      searchers.delete(props.pane.key);
      observer.disconnect();
      input.dispose();
      resized.dispose();
      titled.dispose();
      links.dispose();
      stopFont();
      xterm.dispose();
    };
  });

  createEffect(on(() => props.visible && props.focused && terminalVisible(), (shown) => shown && queueMicrotask(focus)));

  onCleanup(() => {
    disposed = true;
    teardown();
    if (id !== null) {
      sinks.delete(id);
      exits.delete(id);
      void term.kill(id);
    }
  });

  return <div class="terminal-host" ref={host} onFocusIn={props.onFocus} onMouseDown={props.onFocus} />;
}

const DEFAULT_TERMINAL_FONT = '"Cascadia Code", "JetBrains Mono", Consolas, monospace';
const terminalFont = () => {
  const custom = settings["terminal.fontFamily"].trim();
  return custom ? `${custom}, ${DEFAULT_TERMINAL_FONT}` : DEFAULT_TERMINAL_FONT;
};

async function rename(g: Group) {
  const name = await promptText("Nom du terminal", groupTitle(g));
  if (name !== null) g.setName(name.trim() || null);
}

async function profileMenu(e: MouseEvent) {
  const list = await loadProfiles();
  openMenu(e, [
    ...list.map((p) => ({ label: p.name, run: () => void openProfile(p) })),
    "separator" as const,
    ...list.map((p) => ({ label: `Scinder : ${p.name}`, run: () => void openProfile(p, true), disabled: groups().length === 0 })),
  ]);
}

function tabMenu(e: MouseEvent, g: Group) {
  e.preventDefault();
  setActiveGroup(g.key);
  openMenu(e, [
    { label: "Renommer…", run: () => void rename(g) },
    { label: "Scinder", run: () => void openProfile(undefined, true) },
    "separator",
    { label: "Fermer", run: () => closeGroup(g) },
  ]);
}

function SearchBar() {
  let input!: HTMLInputElement;
  const run = (back: boolean) => {
    const pane = focusedPane();
    const s = pane && searchers.get(pane.key);
    if (s && input.value && !s.find(input.value, back)) input.classList.add("not-found");
    else input.classList.remove("not-found");
  };
  const close = () => {
    for (const s of searchers.values()) s.clear();
    setSearchOpen(false);
    const pane = focusedPane();
    if (pane) searchers.get(pane.key)?.focus();
  };
  onMount(() => input.focus());
  return (
    <div class="terminal-search">
      <input
        ref={input}
        placeholder="Rechercher"
        onInput={() => run(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.preventDefault(), run(e.shiftKey));
          else if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), close());
        }}
      />
      <button class="terminal-action" title="Précédent (Maj+Entrée)" onClick={() => run(true)}>
        ↑
      </button>
      <button class="terminal-action" title="Suivant (Entrée)" onClick={() => run(false)}>
        ↓
      </button>
      <button class="terminal-action" title="Fermer (Échap)" onClick={close}>
        ×
      </button>
    </div>
  );
}

export function TerminalPanel() {
  createEffect(() => setCurrentTerminal(focusedPane()?.key ?? null));

  // Afficher le panneau sans terminal en ouvre un.
  createEffect(on(terminalVisible, (shown) => shown && groups().length === 0 && void openProfile()));

  return (
    <section class="terminal-panel" style={{ display: terminalVisible() ? "flex" : "none", height: `${terminalHeight()}px` }}>
      <Sash panel={TERMINAL} edge="top" size={terminalHeight} setSize={setTerminalHeight} />
      <header class="terminal-tabs">
        <For each={groups()}>
          {(g) => (
            <div
              class="terminal-tab"
              classList={{ active: activeGroup() === g.key, exited: g.panes().every((p) => p.exited()) }}
              title="Double-clic pour renommer"
              onClick={() => setActiveGroup(g.key)}
              onDblClick={() => void rename(g)}
              onContextMenu={(e) => tabMenu(e, g)}
            >
              {groupTitle(g)}
              <Show when={g.panes().length > 1}>
                <span class="terminal-count">{g.panes().length}</span>
              </Show>
              <button class="tab-close" title="Fermer le terminal" onClick={(e) => (e.stopPropagation(), closeGroup(g))}>
                ×
              </button>
            </div>
          )}
        </For>
        <button class="terminal-action" title="Nouveau terminal (Ctrl+Shift+`)" onClick={() => void openProfile()}>
          +
        </button>
        <button class="terminal-action" title="Choisir un shell" onClick={(e) => void profileMenu(e)}>
          <ChevronDown size={14} />
        </button>
        <button class="terminal-action" title="Scinder le terminal (Ctrl+Shift+5)" disabled={groups().length === 0} onClick={() => void openProfile(undefined, true)}>
          <Columns2 size={14} />
        </button>
        <span class="spacer" />
        <Show when={searchOpen()}>
          <SearchBar />
        </Show>
        <Show when={!searchOpen()}>
          <button class="terminal-action" title="Rechercher (Ctrl+F dans le terminal)" disabled={groups().length === 0} onClick={() => setSearchOpen(true)}>
            <Search size={14} />
          </button>
        </Show>
        <button class="terminal-action" title="Masquer le panneau (Ctrl+J)" onClick={() => setTerminalVisible(false)}>
          ⌄
        </button>
      </header>
      <div class="terminal-body">
        <For each={groups()}>
          {(g) => (
            <div class="terminal-group" style={{ display: activeGroup() === g.key ? "flex" : "none" }}>
              <For each={g.panes()}>
                {(p) => (
                  <div class="terminal-pane" classList={{ focused: g.panes().length > 1 && g.focused() === p.key }}>
                    <Show when={g.panes().length > 1}>
                      <button class="terminal-pane-close" title={`Fermer ${p.title()}`} onClick={() => closePane(p)}>
                        ×
                      </button>
                    </Show>
                    <TerminalView pane={p} visible={activeGroup() === g.key} focused={g.focused() === p.key} onFocus={() => g.setFocused(p.key)} />
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
        <Show when={groups().length === 0}>
          <div class="hint terminal-empty">Aucun terminal.</div>
        </Show>
      </div>
    </section>
  );
}
