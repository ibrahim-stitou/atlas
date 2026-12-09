import { createSignal, For, onCleanup, onMount, Show } from "solid-js";

export type MenuItem = { label: string; keys?: string; run: () => void; disabled?: boolean } | "separator";

const [menu, setMenu] = createSignal<{ x: number; y: number; items: MenuItem[] } | null>(null);

/** Ouvre un menu contextuel à la position de l'événement. */
export function openMenu(e: MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  setMenu({ x: e.clientX, y: e.clientY, items });
}

export function ContextMenu() {
  let el: HTMLDivElement | undefined;
  const close = () => setMenu(null);

  onMount(() => {
    const onDown = (e: MouseEvent) => {
      if (el && !el.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    onCleanup(() => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    });
  });

  // Reste dans la fenêtre même ouvert près d'un bord.
  const position = (m: { x: number; y: number; items: MenuItem[] }) => {
    const height = m.items.reduce((h, i) => h + (i === "separator" ? 9 : 26), 8);
    return {
      left: `${Math.min(m.x, window.innerWidth - 248)}px`,
      top: `${Math.min(m.y, window.innerHeight - height - 4)}px`,
    };
  };

  return (
    <Show when={menu()}>
      {(m) => (
        <div class="context-menu" ref={el} style={position(m())} onContextMenu={(e) => e.preventDefault()}>
          <For each={m().items}>
            {(item) =>
              item === "separator" ? (
                <div class="context-separator" />
              ) : (
                <button
                  class="context-item"
                  disabled={item.disabled}
                  onClick={() => {
                    close();
                    item.run();
                  }}
                >
                  <span>{item.label}</span>
                  <Show when={item.keys}>
                    <kbd>{item.keys}</kbd>
                  </Show>
                </button>
              )
            }
          </For>
        </div>
      )}
    </Show>
  );
}
