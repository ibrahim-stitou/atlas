// Barre de débogage flottante au-dessus de l'éditeur, visible pendant une session.
import { createSignal, Show } from "solid-js";
import {
  continueExecution,
  debugStatus,
  pauseExecution,
  restartDebugging,
  stepInto,
  stepOut,
  stepOver,
  stopDebugging,
} from "../lib/debug";

const KEY = "lumen.debugToolbar.x";

export function DebugToolbar() {
  // Décalage horizontal depuis le centre, réglé en faisant glisser la poignée.
  const [x, setX] = createSignal(Number(localStorage.getItem(KEY)) || 0);
  const status = debugStatus;

  const drag = (e: PointerEvent) => {
    e.preventDefault();
    const bar = (e.currentTarget as HTMLElement).parentElement!;
    const host = bar.parentElement!.getBoundingClientRect();
    const start = e.clientX;
    const from = x();
    const half = (host.width - bar.offsetWidth) / 2;
    const move = (ev: PointerEvent) => setX(Math.max(-half, Math.min(half, from + ev.clientX - start)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(KEY, String(Math.round(x())));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <Show when={status() !== "inactive"}>
      <div class="debug-float" style={{ transform: `translateX(calc(-50% + ${x()}px))` }}>
        <span class="debug-float-grip" title="Déplacer" onPointerDown={drag} onDblClick={() => (setX(0), localStorage.removeItem(KEY))}>
          ⋮⋮
        </span>
        <Show
          when={status() === "stopped"}
          fallback={
            <button title="Pause (F6)" disabled={status() !== "running"} onClick={() => void pauseExecution()}>
              ❚❚
            </button>
          }
        >
          <button class="debug-float-continue" title="Continuer (F5)" onClick={() => void continueExecution()}>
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
        <button title="Redémarrer (Ctrl+Maj+F5)" onClick={() => void restartDebugging()}>
          ↻
        </button>
        <button class="debug-float-stop" title="Arrêter (Maj+F5)" onClick={() => void stopDebugging()}>
          ■
        </button>
      </div>
    </Show>
  );
}
