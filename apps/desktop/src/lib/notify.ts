// Notifications : bulles en bas à droite, avec actions, et historique consultable
// depuis la barre d'état.
import { createSignal } from "solid-js";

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
}

const MAX_VISIBLE = 4;
const MAX_HISTORY = 50;
const DELAY: Record<NoticeKind, number> = { info: 5000, warning: 8000, error: 12000 };

export const [toasts, setToasts] = createSignal<Notice[]>([]);
export const [history, setHistory] = createSignal<Notice[]>([]);
/** Notifications arrivées depuis la dernière ouverture de l'historique. */
export const [unread, setUnread] = createSignal(0);
export const [centerOpen, setCenterOpen] = createSignal(false);

const timers = new Map<number, ReturnType<typeof setTimeout>>();
let nextId = 1;

export function notify(
  message: string,
  options: { kind?: NoticeKind; actions?: NoticeAction[]; timeout?: number } = {},
): number {
  const kind = options.kind ?? "info";
  const actions = options.actions ?? [];
  // Le même message encore affiché : on le compte au lieu de l'empiler.
  const same = toasts().find((t) => t.message === message && t.kind === kind);
  if (same) {
    setToasts((list) => list.map((t) => (t.id === same.id ? { ...t, count: t.count + 1, at: Date.now() } : t)));
    schedule(same.id, options.timeout ?? DELAY[kind]);
    return same.id;
  }
  const notice: Notice = { id: nextId++, kind, message, actions, at: Date.now(), count: 1 };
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
