import { Show } from "solid-js";
import { keyCapture } from "../lib/ui";
import { t } from "../lib/i18n";

/** Bandeau affiché pendant la saisie d'un raccourci ; la touche est lue par installShortcuts. */
export function KeyCapture() {
  return (
    <Show when={keyCapture()}>
      {(c) => (
        <div class="key-capture" role="dialog" aria-live="polite">
          <div class="key-capture-title">{c().title}</div>
          <div class="key-capture-hint">{t("Appuyez sur la combinaison voulue · Échap pour annuler")}</div>
        </div>
      )}
    </Show>
  );
}
