import { createEffect, createSignal, For, Show } from "solid-js";
import { copyPath, reveal } from "../lib/explorer";
import { activate, activePath, closeAll, closeOthers, closeTab, closeToRight, keepTab, moveTab, tabs, togglePin } from "../lib/workspace";
import { clampMove, dropIndex } from "../lib/tabsLogic";
import { t } from "../lib/i18n";
import { openMenu } from "./ContextMenu";
import { FileIcon, Pin } from "./Icons";

/** Glisser au-delà de ce seuil (px) déplace l'onglet plutôt que de l'activer. */
const DRAG_THRESHOLD = 5;

export function Tabs() {
  let bar!: HTMLDivElement;
  // Glisser-déposer au pointeur : le glisser HTML5 est capté par la fenêtre (dépôt de fichiers).
  const [drag, setDrag] = createSignal<{ from: number; to: number } | null>(null);

  const startDrag = (e: PointerEvent, index: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".tab-close")) return;
    const x0 = e.clientX;
    let moving = false;
    const el = e.currentTarget as HTMLElement;
    const onMove = (ev: PointerEvent) => {
      if (!moving && Math.abs(ev.clientX - x0) < DRAG_THRESHOLD) return;
      if (!moving) el.setPointerCapture(ev.pointerId);
      moving = true;
      const rects = [...bar.querySelectorAll<HTMLElement>(".tab")].map((n) => n.getBoundingClientRect());
      setDrag({ from: index, to: clampMove(tabs, index, dropIndex(ev.clientX, rects, index)) });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const d = drag();
      setDrag(null);
      if (moving && d) {
        moveTab(d.from, d.to);
        // Le clic qui suit le relâchement ne doit pas réactiver l'onglet d'origine.
        window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      class="tabs"
      ref={(el) => {
        bar = el;
        // L'onglet actif reste visible quand la barre défile.
        createEffect(() => {
          activePath();
          queueMicrotask(() => el.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
        });
      }}
      onWheel={(e) => {
        // Molette verticale : défilement horizontal des onglets.
        if (e.deltaY && !e.deltaX) {
          e.currentTarget.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      }}
    >
      <For each={tabs}>
        {(tab, index) => (
          <div
            class="tab"
            classList={{
              active: activePath() === tab.path,
              preview: !!tab.preview,
              pinned: !!tab.pinned,
              dragging: drag()?.from === index(),
              "drop-before": !!drag() && drag()!.to === index() && drag()!.to < drag()!.from,
              "drop-after": !!drag() && drag()!.to === index() && drag()!.to > drag()!.from,
            }}
            onPointerDown={(e) => startDrag(e, index())}
            onClick={() => activate(tab.path)}
            onDblClick={() => keepTab(tab.path)}
            onAuxClick={(e) => e.button === 1 && void closeTab(tab.path)}
            onContextMenu={(e) =>
              openMenu(e, [
                { label: "Fermer", keys: "Ctrl+W", run: () => void closeTab(tab.path) },
                { label: "Fermer les autres", run: () => void closeOthers(tab.path) },
                { label: "Fermer les onglets à droite", run: () => void closeToRight(tab.path) },
                { label: "Fermer tout", run: () => void closeAll() },
                "separator",
                { label: tab.pinned ? "Désépingler" : "Épingler", run: () => togglePin(tab.path) },
                ...(tab.preview ? [{ label: "Garder ouvert", run: () => keepTab(tab.path) }] : []),
                "separator",
                { label: "Copier le chemin", run: () => void copyPath(tab.path) },
                { label: "Copier le chemin relatif", run: () => void copyPath(tab.path, true) },
                { label: "Afficher dans l'explorateur du système", run: () => reveal(tab.path) },
              ])
            }
            title={tab.preview ? `${tab.path} — ${t("aperçu")}` : tab.path}
          >
            <FileIcon name={tab.name} size={14} />
            <span>{tab.name}</span>
            <Show
              when={tab.pinned && !tab.dirty}
              fallback={
                <button
                  class="tab-close"
                  classList={{ dirty: tab.dirty }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(tab.path);
                  }}
                  aria-label={t("Fermer")}
                >
                  {tab.dirty ? "●" : "×"}
                </button>
              }
            >
              <button
                class="tab-close tab-pin"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePin(tab.path);
                }}
                title={t("Désépingler")}
                aria-label={t("Désépingler")}
              >
                <Pin size={12} />
              </button>
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}
