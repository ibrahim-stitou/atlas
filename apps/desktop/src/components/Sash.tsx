// Poignée de redimensionnement d'un panneau : glisser pour changer sa taille,
// double-clic pour revenir à la taille d'origine.
import { clampSize, type PanelSize, saveSize } from "../lib/ui";

export function Sash(props: {
  panel: PanelSize;
  /** "left" : poignée sur le bord gauche du panneau (le panneau grandit vers la gauche). */
  edge: "left" | "right" | "top";
  size: () => number;
  setSize: (value: number) => void;
}) {
  const vertical = () => props.edge === "top";

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const start = vertical() ? e.clientY : e.clientX;
    const startSize = props.size();
    // Le panneau grandit quand on s'éloigne de lui : vers la gauche ou vers le haut.
    const sign = props.edge === "right" ? 1 : -1;
    document.body.classList.add(vertical() ? "resizing-y" : "resizing-x");

    const move = (ev: PointerEvent) => {
      const pos = vertical() ? ev.clientY : ev.clientX;
      props.setSize(clampSize(props.panel, startSize + sign * (pos - start)));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-x", "resizing-y");
      saveSize(props.panel, props.size());
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  return (
    <div
      class={`sash sash-${props.edge}`}
      role="separator"
      aria-orientation={vertical() ? "horizontal" : "vertical"}
      onPointerDown={onPointerDown}
      onDblClick={() => {
        props.setSize(props.panel.initial);
        saveSize(props.panel, props.panel.initial);
      }}
    />
  );
}
