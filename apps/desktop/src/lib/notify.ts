// Notifications : bulles en bas à droite, avec actions, et historique consultable
// depuis la barre d'état.
import { createSignal } from "solid-js";
import { parseMuted, routeNotice } from "./notifyLogic";

export type NoticeKind = "error" | "warning" | "info";

export interface NoticeAction {
  label: string;
  run: () => void;
}

export interface Notice {
  id: number;
  kind: NoticeKind;
  message: string;
  actions: NoticeAction[];
  at: number;
  /** Nombre d'occurrences du même message, affiché si plus d'une. */
  count: number;
  /** Clé pour « Ne plus afficher » (absente pour les erreurs, qui passent toujours). */
  muteKey?: string;
}

const MAX_VISIBLE = 4;
const MAX_HISTORY = 50;
const DELAY: Record<NoticeKind, number> = { info: 5000, warning: 8000, error: 12000 };

export const [toasts, setToasts] = createSignal<Notice[]>([]);
export const [history, setHistory] = createSignal<Notice[]>([]);
/** Notifications arrivées depuis la dernière ouverture de l'historique. */
export const [unread, setUnread] = createSignal(0);
export const [centerOpen, setCenterOpen] = createSignal(false);

const MUTED_KEY = "lumen.mutedNotices";
const DND_KEY = "lumen.doNotDisturb";
const muted = parseMuted(localStorage.getItem(MUTED_KEY));
/** Ne pas déranger : avertissements et informations vont dans l'historique sans bulle. */
export const [doNotDisturb, setDnd] = createSignal(localStorage.getItem(DND_KEY) === "1");
export const [mutedCount, setMutedCount] = createSignal(muted.size);

export function toggleDoNotDisturb() {
  const on = !doNotDisturb();
  setDnd(on);
  localStorage.setItem(DND_KEY, on ? "1" : "0");
  if (on) for (const t of toasts()) if (t.kind !== "error") dismiss(t.id);
}

/** « Ne plus afficher » : le message ne revient plus, ni en bulle ni dans l'historique. */
export function muteNotice(notice: Notice) {
  if (!notice.muteKey) return;
  muted.add(notice.muteKey);
  localStorage.setItem(MUTED_KEY, JSON.stringify([...muted]));
  setMutedCount(muted.size);
  dismiss(notice.id);
}

export function unmuteAll() {
  muted.clear();
  localStorage.removeItem(MUTED_KEY);
  setMutedCount(0);
}

const timers = new Map<number, ReturnType<typeof setTimeout>>();
let nextId = 1;

export function notify(
  message: string,
  options: { kind?: NoticeKind; actions?: NoticeAction[]; timeout?: number; key?: string } = {},
): number {
  const kind = options.kind ?? "info";
  const actions = options.actions ?? [];
  const muteKey = kind === "error" ? undefined : (options.key ?? message);
  const route = routeNotice(kind, muteKey ?? "", muted, doNotDisturb());
  if (route === "muted") return 0;
  // Le même message encore affiché : on le compte au lieu de l'empiler.
  const same = toasts().find((t) => t.message === message && t.kind === kind);
  if (same) {
    setToasts((list) => list.map((t) => (t.id === same.id ? { ...t, count: t.count + 1, at: Date.now() } : t)));
    schedule(same.id, options.timeout ?? DELAY[kind]);
    return same.id;
  }
  const notice: Notice = { id: nextId++, kind, message, actions, at: Date.now(), count: 1, muteKey };
  if (route === "history") {
    // Ne pas déranger : le même message déjà dans l'historique est compté, pas répété.
    const prev = history()[0];
    if (prev && prev.message === message && prev.kind === kind) {
      setHistory((list) => [{ ...prev, count: prev.count + 1, at: Date.now() }, ...list.slice(1)]);
      return prev.id;
    }
    setHistory((list) => [notice, ...list].slice(0, MAX_HISTORY));
    if (!centerOpen()) setUnread((n) => n + 1);
    return notice.id;
  }
  setToasts((list) => [...list, notice].slice(-MAX_VISIBLE));
  setHistory((list) => [notice, ...list].slice(0, MAX_HISTORY));
  if (!centerOpen()) setUnread((n) => n + 1);
  schedule(notice.id, options.timeout ?? (actions.length ? DELAY.error : DELAY[kind]));
  return notice.id;
}

export const notifyError = (message: string, actions?: NoticeAction[]) => notify(message, { kind: "error", actions });
export const notifyWarning = (message: string, actions?: NoticeAction[]) => notify(message, { kind: "warning", actions });
export const notifyInfo = (message: string, actions?: NoticeAction[]) => notify(message, { kind: "info", actions });

function schedule(id: number, delay: number) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => dismiss(id), delay));
}

/** Survol d'une bulle : elle reste ; à la sortie, elle part après un court délai. */
export function holdToast(id: number, hold: boolean) {
  if (hold) clearTimeout(timers.get(id));
  else schedule(id, 3000);
}

export function dismiss(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  setToasts((list) => list.filter((t) => t.id !== id));
}

export function toggleCenter() {
  const open = !centerOpen();
  setCenterOpen(open);
  if (open) {
    setUnread(0);
    for (const t of toasts()) dismiss(t.id);
  }
}

export function clearHistory() {
  setHistory([]);
  setUnread(0);
}
