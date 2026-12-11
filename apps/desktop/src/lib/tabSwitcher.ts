// Ctrl+Tab : passer d'un onglet à l'autre dans l'ordre d'utilisation.
// La liste reste affichée tant que Ctrl est maintenu ; relâcher Ctrl ouvre l'onglet choisi, Échap annule.
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { cycle, mruOrder, touch } from "./tabSwitcherLogic";
import { activate, activePath, tabs } from "./workspace";

let order: string[] = [];
createRoot(() =>
  createEffect(
    on(activePath, (path) => {
      if (path && !switcher()) order = touch(order, path);
    }),
  ),
);

export const [switcher, setSwitcher] = createSignal<{ items: string[]; index: number } | null>(null);

function step(direction: number) {
  const current = switcher();
  if (current) return setSwitcher({ ...current, index: cycle(current.index, direction, current.items.length) });
  const items = mruOrder(order, tabs.map((t) => t.path));
  if (items.length < 2) return;
  setSwitcher({ items, index: direction > 0 ? 1 : items.length - 1 });
}

function commit() {
  const current = switcher();
  setSwitcher(null);
  if (current) activate(current.items[current.index]);
}

/** Depuis la palette : onglet utilisé juste avant. */
export function switchToPrevious() {
  const items = mruOrder(order, tabs.map((t) => t.path));
  if (items.length > 1) activate(items[1]);
}

export function installTabSwitcher(): () => void {
  const onDown = (e: KeyboardEvent) => {
    if (e.key === "Tab" && e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      step(e.shiftKey ? -1 : 1);
    } else if (switcher() && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setSwitcher(null);
    }
  };
  const onUp = (e: KeyboardEvent) => {
    if (e.key === "Control" && switcher()) commit();
  };
  const onBlur = () => setSwitcher(null);
  window.addEventListener("keydown", onDown, true);
  window.addEventListener("keyup", onUp, true);
  window.addEventListener("blur", onBlur);
  return () => {
    window.removeEventListener("keydown", onDown, true);
    window.removeEventListener("keyup", onUp, true);
    window.removeEventListener("blur", onBlur);
  };
}
