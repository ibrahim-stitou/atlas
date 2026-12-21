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
  // Glisser-déposer au pointeur (le glisser HTML5 est capté par la fenêtre pour le dépôt de fichiers) :
  // l'onglet suit la souris, les autres glissent pour lui faire de la place.
  const [drag, setDrag] = createSignal<{ from: number; to: number; dx: number; width: number } | null>(null);
  const [settling, setSettling] = createSignal(false);

  const startDrag = (e: PointerEvent, index: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".tab-close")) return;
    const x0 = e.clientX;
    const scroll0 = bar.scrollLeft;
    let moving = false;
    const el = e.currentTarget as HTMLElement;
    // Positions d'origine : la place d'arrivée se calcule sur elles, pas sur les onglets déjà décalés.
    let rects: { left: number; width: number }[] = [];
    const onMove = (ev: PointerEvent) => {
      if (!moving && Math.abs(ev.clientX - x0) < DRAG_THRESHOLD) return;
      if (!moving) {
        el.setPointerCapture(ev.pointerId);
        rects = [...bar.querySelectorAll<HTMLElement>(".tab")].map((n) => n.getBoundingClientRect());
        moving = true;
      }
      // Près des bords, la barre défile.
      const box = bar.getBoundingClientRect();
      if (ev.clientX < box.left + 30) bar.scrollLeft -= 12;
      else if (ev.clientX > box.right - 30) bar.scrollLeft += 12;
      const shift = bar.scrollLeft - scroll0;
      const r = rects[index];
      const min = box.left - r.left + shift;
      const max = box.right - (r.left + r.width) + shift;
      const dx = Math.min(Math.max(ev.clientX - x0 + shift, min), max);
      const centre = r.left - shift + dx + r.width / 2;
      const to = clampMove(tabs, index, dropIndex(centre + shift, rects, index));
      setDrag({ from: index, to, dx, width: r.width });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const d = drag();
      if (!moving || !d) return setDrag(null);
      // Sans transition au moment du dépôt : l'onglet reste où on l'a lâché.
      setSettling(true);
      setDrag(null);
      moveTab(d.from, d.to);
      requestAnimationFrame(() => setSettling(false));
      // Le clic qui suit le relâchement ne doit pas réactiver l'onglet d'origine.
      window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  /** Décalage d'un onglet pendant le glisser. */
  const offset = (i: number) => {
    const d = drag();
    if (!d) return 0;
    if (i === d.from) return d.dx;
    if (d.from < d.to && i > d.from && i <= d.to) return -d.width;
    if (d.to < d.from && i >= d.to && i < d.from) return d.width;
    return 0;
  };

  return (
    <div
      class="tabs"
      role="tablist"
      aria-label={t("Fichiers ouverts")}
      classList={{ "tabs-dragging": !!drag() }}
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
            role="tab"
            aria-selected={activePath() === tab.path}
            aria-label={tab.name + (tab.dirty ? `, ${t("modifié")}` : "") + (tab.pinned ? `, ${t("épinglé")}` : "")}
            classList={{
              active: activePath() === tab.path,
              preview: !!tab.preview,
              pinned: !!tab.pinned,
              deleted: !!tab.deleted,
              dragging: drag()?.from === index(),
              shifting: !!drag() && drag()!.from !== index() && !settling(),
            }}
            style={{ transform: offset(index()) ? `translateX(${offset(index())}px)` : undefined }}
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
            title={tab.deleted ? `${tab.path} — ${t("supprimé du disque (Ctrl+S le recrée)")}` : tab.preview ? `${tab.path} — ${t("aperçu")}` : tab.path}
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
