// Bulles de notification et historique (ouvert depuis la cloche de la barre d'état).
import { For, type JSX, onCleanup, onMount, Show } from "solid-js";
import {
  centerOpen,
  clearHistory,
  dismiss,
  history,
  doNotDisturb,
  holdToast,
  mutedCount,
  muteNotice,
  type Notice,
  type NoticeKind,
  setCenterOpen,
  toasts,
  toggleDoNotDisturb,
  unmuteAll,
} from "../lib/notify";
import { t } from "../lib/i18n";
import { CircleX, Info, TriangleAlert, X } from "./Icons";

const KIND_ICON: Record<NoticeKind, () => JSX.Element> = {
  error: () => <CircleX size={16} class="notice-icon error" />,
  warning: () => <TriangleAlert size={16} class="notice-icon warning" />,
  info: () => <Info size={16} class="notice-icon info" />,
};

function NoticeBody(props: { notice: Notice; onAction?: () => void; canMute?: boolean }) {
  return (
    <>
      <div class="notice-line">
        {KIND_ICON[props.notice.kind]()}
        <span class="notice-message">{props.notice.message}</span>
        <Show when={props.notice.count > 1}>
          <span class="notice-count">×{props.notice.count}</span>
        </Show>
      </div>
      <Show when={props.notice.actions.length || (props.canMute && props.notice.muteKey)}>
        <div class="notice-actions">
          <For each={props.notice.actions}>
            {(action) => (
              <button
                onClick={() => {
                  action.run();
                  props.onAction?.();
                }}
              >
                {action.label}
              </button>
            )}
          </For>
          <Show when={props.canMute && props.notice.muteKey}>
            <button class="notice-mute" title={t("Ce message ne sera plus affiché (Notifications : réafficher les messages masqués)")} onClick={() => muteNotice(props.notice)}>
              {t("Ne plus afficher")}
            </button>
          </Show>
        </div>
      </Show>
    </>
  );
}

export function Toasts() {
  return (
    <div class="toasts" role="status" aria-live="polite">
      <For each={toasts()}>
        {(notice) => (
          <div
            class={`toast ${notice.kind}`}
            role={notice.kind === "error" ? "alert" : undefined}
            onMouseEnter={() => holdToast(notice.id, true)}
            onMouseLeave={() => holdToast(notice.id, false)}
          >
            <button class="toast-close" aria-label="Fermer" onClick={() => dismiss(notice.id)}>
              <X size={14} />
            </button>
            <NoticeBody notice={notice} onAction={() => dismiss(notice.id)} canMute />
          </div>
        )}
      </For>
    </div>
  );
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Échap ferme le centre (écoute en phase de capture : passe avant les raccourcis de l'éditeur). */
function CloseOnEscape() {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    setCenterOpen(false);
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
  return null;
}

export function NotificationCenter() {
  return (
    <Show when={centerOpen()}>
      <CloseOnEscape />
      <section class="notice-center" aria-label="Notifications">
        <header>
          <strong>Notifications</strong>
          <button classList={{ on: doNotDisturb() }} title={t("Avertissements et informations sans bulle ; les erreurs restent affichées")} onClick={toggleDoNotDisturb}>
            {t("Ne pas déranger")}
          </button>
          <Show when={mutedCount()}>
            <button title={t("Réafficher les messages masqués par « Ne plus afficher »")} onClick={unmuteAll}>
              {t("{n} masqué(s)", { n: String(mutedCount()) })}
            </button>
          </Show>
          <button onClick={clearHistory} disabled={!history().length}>
            Tout effacer
          </button>
          <button class="toast-close" aria-label="Fermer" onClick={() => setCenterOpen(false)}>
            <X size={14} />
          </button>
        </header>
        <div class="notice-list">
          <For each={history()} fallback={<p class="notice-empty">Aucune notification.</p>}>
            {(notice) => (
              <div class={`notice-item ${notice.kind}`}>
                <NoticeBody notice={notice} />
                <span class="notice-time">{time(notice.at)}</span>
              </div>
            )}
          </For>
        </div>
      </section>
    </Show>
  );
}
