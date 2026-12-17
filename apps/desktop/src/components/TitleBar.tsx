import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { commands } from "../lib/commands";
import { MENUS, neighbourMenu, resolveMenu, type ResolvedItem } from "../lib/menusLogic";
import { activePath, tabs, workspace } from "../lib/workspace";
import { windowTitle } from "../lib/windowTitleLogic";
import { settings } from "../lib/settings";
import { t, tTitle } from "../lib/i18n";
import { RunWidget } from "./RunWidget";

const byId = (id: string) => commands.find((c) => c.id === id);
const lookup = (id: string) => {
  const c = byId(id);
  return c && { title: tTitle(c.title), keys: c.keys };
};

/** Barre d'Atlas sous Windows, sauf réglage « Système » (cadre natif). */
export const customTitleBar = () => typeof navigator !== "undefined" && /win/i.test(navigator.platform) && settings["window.titleBarStyle"] !== "native";

/** Barre de titre d'Atlas (Windows, fenêtre sans cadre) : menus, titre, boutons de la fenêtre. */
export function TitleBar() {
  const [open, setOpen] = createSignal<number | null>(null);
  const [focused, setFocused] = createSignal(-1);
  const [maximized, setMaximized] = createSignal(false);
  const [mnemonics, setMnemonics] = createSignal(false);
  let bar: HTMLElement | undefined;
  const win = getCurrentWindow();

  const title = createMemo(() => {
    const path = activePath();
    return windowTitle(path, workspace(), tabs.find((t) => t.path === path)?.dirty ?? false);
  });
  const items = createMemo(() => {
    const i = open();
    return i === null ? [] : resolveMenu(MENUS[i].entries, lookup);
  });
  const selectable = () => items().flatMap((it, i) => (it === "-" ? [] : [i]));

  const close = () => {
    setOpen(null);
    setFocused(-1);
  };
  const show = (i: number, focusFirst = false) => {
    setOpen(i);
    setFocused(focusFirst ? (selectable()[0] ?? -1) : -1);
  };
  const run = (item: ResolvedItem) => {
    close();
    // Après fermeture du menu : l'éditeur retrouve le focus avant la commande.
    queueMicrotask(() => byId(item.id)?.run());
  };
  const step = (delta: number) => {
    const list = selectable();
    if (!list.length) return;
    const at = list.indexOf(focused());
    setFocused(list[at < 0 ? (delta > 0 ? 0 : list.length - 1) : (at + delta + list.length) % list.length]);
  };

  onMount(() => {
    const syncMax = () => void win.isMaximized().then(setMaximized).catch(() => {});
    syncMax();
    const unlisten = win.onResized(syncMax);

    const onDown = (e: MouseEvent) => {
      if (open() !== null && bar && !bar.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      setMnemonics(e.altKey && e.key === "Alt");
      const current = open();
      if (current !== null) {
        const handled = ["Escape", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "Home", "End"].includes(e.key);
        if (!handled) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") close();
        else if (e.key === "ArrowDown") step(1);
        else if (e.key === "ArrowUp") step(-1);
        else if (e.key === "Home") setFocused(selectable()[0] ?? -1);
        else if (e.key === "End") setFocused(selectable().at(-1) ?? -1);
        else if (e.key === "ArrowLeft" || e.key === "ArrowRight") show(neighbourMenu(current, e.key === "ArrowLeft" ? -1 : 1, MENUS.length), true);
        else if (e.key === "Enter") {
          const it = items()[focused()];
          if (it && it !== "-") run(it);
        }
        return;
      }
      // Alt+lettre ouvre un menu, sauf dans le terminal (Alt+F, Alt+D… y servent au shell).
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if ((document.activeElement as HTMLElement | null)?.closest(".xterm")) return;
      const i = MENUS.findIndex((m) => e.code === `Key${m.mnemonic.toUpperCase()}`);
      if (i < 0) return;
      e.preventDefault();
      e.stopPropagation();
      show(i, true);
    };
    const onUp = (e: KeyboardEvent) => e.key === "Alt" && setMnemonics(false);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", close);
    onCleanup(() => {
      void unlisten.then((u) => u());
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", close);
    });
  });

  const label = (text: string, mnemonic: string) => {
    const i = text.toLowerCase().indexOf(mnemonic);
    if (i < 0) return text;
    return (
      <>
        {text.slice(0, i)}
        <span classList={{ "titlebar-mnemonic": mnemonics() || open() !== null }}>{text.charAt(i)}</span>
        {text.slice(i + 1)}
      </>
    );
  };

  return (
    <header class="titlebar" ref={bar} data-tauri-drag-region>
      <div class="titlebar-logo" data-tauri-drag-region aria-hidden="true">
        <svg viewBox="0 0 16 16" width="15" height="15">
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="var(--accent)" stroke-width="1.6" />
          <circle cx="8" cy="8" r="2.4" fill="var(--accent)" />
        </svg>
      </div>
      <nav class="titlebar-menus" role="menubar">
        <For each={MENUS}>
          {(m, i) => (
            <div class="titlebar-menu-slot">
              <button
                class="titlebar-menu"
                classList={{ open: open() === i() }}
                role="menuitem"
                aria-haspopup="true"
                aria-expanded={open() === i()}
                onMouseDown={(e) => {
                  e.preventDefault();
                  open() === i() ? close() : show(i());
                }}
                onMouseEnter={() => open() !== null && open() !== i() && show(i())}
              >
                {label(t(m.label), m.mnemonic)}
              </button>
              <Show when={open() === i()}>
                <div class="titlebar-dropdown" role="menu" onMouseDown={(e) => e.preventDefault()}>
                  <For each={items()}>
                    {(it, j) =>
                      it === "-" ? (
                        <div class="context-separator" />
                      ) : (
                        <button
                          class="context-item"
                          classList={{ focused: focused() === j() }}
                          role="menuitem"
                          onMouseEnter={() => setFocused(j())}
                          onClick={() => run(it)}
                        >
                          <span>{it.label}</span>
                          <Show when={it.keys}>
                            <kbd>{it.keys}</kbd>
                          </Show>
                        </button>
                      )
                    }
                  </For>
                </div>
              </Show>
            </div>
          )}
        </For>
      </nav>
      <div class="titlebar-title" data-tauri-drag-region title={title()}>
        {title()}
      </div>
      <RunWidget />
      <div class="titlebar-controls">
        <button class="titlebar-control" title={t("Réduire")} aria-label={t("Réduire")} onClick={() => void win.minimize()}>
          <svg viewBox="0 0 10 10" width="10" height="10"><path d="M0 5h10" stroke="currentColor" /></svg>
        </button>
        <button class="titlebar-control" title={t(maximized() ? "Restaurer" : "Agrandir")} aria-label={t(maximized() ? "Restaurer" : "Agrandir")} onClick={() => void win.toggleMaximize()}>
          <Show
            when={maximized()}
            fallback={<svg viewBox="0 0 10 10" width="10" height="10"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" /></svg>}
          >
            <svg viewBox="0 0 10 10" width="10" height="10">
              <path d="M2.5 2.5V0.5h7v7h-2M0.5 2.5h7v7h-7z" fill="none" stroke="currentColor" />
            </svg>
          </Show>
        </button>
        <button class="titlebar-control close" title={t("Fermer")} aria-label={t("Fermer")} onClick={() => void win.close()}>
          <svg viewBox="0 0 10 10" width="10" height="10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>
        </button>
      </div>
    </header>
  );
}
