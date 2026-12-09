import { createEffect, Show } from "solid-js";
import { inputRequest, setInputRequest } from "../lib/ui";

export function InputBox() {
  let input!: HTMLInputElement;

  const finish = (value: string | null) => {
    const req = inputRequest();
    setInputRequest(null);
    req?.resolve(value);
  };

  createEffect(() => {
    if (!inputRequest()) return;
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  });

  return (
    <Show when={inputRequest()}>
      {(req) => (
        <div class="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && finish(null)}>
          <div class="palette input-box">
            <label class="input-box-title">{req().title}</label>
            <input
              ref={input}
              value={req().value}
              spellcheck={false}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  finish(e.currentTarget.value.trim() || null);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  finish(null);
                }
              }}
            />
            <div class="input-box-hint">Entrée pour valider, Échap pour annuler</div>
          </div>
        </div>
      )}
    </Show>
  );
}
