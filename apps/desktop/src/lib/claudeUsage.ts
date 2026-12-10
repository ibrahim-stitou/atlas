// Consommation de Claude Code, d'après le flux stream-json (fonctions pures, testées) :
// - `modelUsage` du message `result` : tokens et coût par modèle, fenêtre de contexte ;
// - `rate_limit_event` : quota de l'abonnement (fenêtre de 5 h, semaine) ;
// - historique local par jour, projet et modèle, alimenté par `model_usage_since_last_result`.

export interface ModelUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  contextWindow?: number;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** `modelUsage` (camelCase de Claude Code) → tokens et coût par modèle. */
export function readModelUsage(raw: unknown): Record<string, ModelUsage> {
  const out: Record<string, ModelUsage> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [model, u] of Object.entries(raw as Record<string, any>)) {
    if (!u || typeof u !== "object") continue;
    out[model] = {
      input: num(u.inputTokens),
      output: num(u.outputTokens),
      cacheRead: num(u.cacheReadInputTokens),
      cacheWrite: num(u.cacheCreationInputTokens),
      cost: num(u.costUSD),
      contextWindow: num(u.contextWindow) || undefined,
    };
  }
  return out;
}

export const totalTokens = (u: ModelUsage) => u.input + u.output + u.cacheRead + u.cacheWrite;

/** Fenêtre de contexte du modèle : celle annoncée par Claude Code, sinon d'après le nom. */
export function contextWindowOf(model: string | undefined, models: Record<string, ModelUsage>): number {
  const known = model ? models[model]?.contextWindow : undefined;
  if (known) return known;
  const any = Object.values(models).find((u) => u.contextWindow)?.contextWindow;
  if (any) return any;
  return model?.includes("[1m]") ? 1_000_000 : 200_000;
}

/** Marge que Claude Code garde libre avant de compacter automatiquement (`/context`). */
export const AUTOCOMPACT_BUFFER = 33_000;

export const percentOf = (used: number, total: number) => (total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0);

// ── Quota de l'abonnement ───────────────────────────────────────────────────

export interface QuotaWindow {
  /** 0 à 100. */
  percent: number;
  /** Heure de réinitialisation, en ms. */
  resetsAt: number | null;
  /** `allowed`, `allowed_warning`, `rejected`. */
  status: string;
}

export interface Quota {
  fiveHour?: QuotaWindow;
  sevenDay?: QuotaWindow;
  status: string;
  /** Crédits au-delà du forfait activés. */
  overage: boolean;
  at: number;
}

function readWindow(w: any): QuotaWindow | undefined {
  if (!w || typeof w !== "object" || typeof w.utilization !== "number") return undefined;
  return {
    percent: Math.round(Math.min(Math.max(w.utilization, 0), 1) * 100),
    resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null,
    status: typeof w.status === "string" ? w.status : "allowed",
  };
}

/** `rate_limit_info` d'un message `rate_limit_event`. */
export function readRateLimit(info: any, now = Date.now()): Quota | null {
  if (!info || typeof info !== "object") return null;
  const windows = info.unifiedWindows ?? {};
  const quota: Quota = {
    fiveHour: readWindow(windows.five_hour),
    sevenDay: readWindow(windows.seven_day),
    status: typeof info.status === "string" ? info.status : "allowed",
    overage: !!info.isUsingOverage,
    at: now,
  };
  // Anciennes versions : une seule fenêtre au premier niveau.
  if (!quota.fiveHour && !quota.sevenDay) {
    const single = readWindow(info);
    if (!single) return null;
    if (info.rateLimitType === "seven_day") quota.sevenDay = single;
    else quota.fiveHour = single;
  }
  return quota;
}

/** « dans 2 h 05 », « dans 3 j » ; null si l'heure est passée. */
export function untilText(at: number | null, now = Date.now()): string | null {
  if (at == null || at <= now) return null;
  const minutes = Math.round((at - now) / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${String(minutes % 60).padStart(2, "0")}`;
  return `${Math.round(hours / 24)} j`;
}

// ── Historique local ────────────────────────────────────────────────────────

export interface UsageRecord {
  /** AAAA-MM-JJ, heure locale. */
  day: string;
  project: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  requests: number;
}

export const HISTORY_DAYS = 180;

export function dayKey(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** Ajoute la consommation d'un tour (par modèle) et oublie ce qui a plus de 180 jours. */
export function addUsage(
  history: UsageRecord[],
  usage: Record<string, ModelUsage>,
  project: string,
  now = new Date(),
): UsageRecord[] {
  const day = dayKey(now);
  const out = history.map((r) => ({ ...r }));
  for (const [model, u] of Object.entries(usage)) {
    if (!totalTokens(u) && !u.cost) continue;
    let r = out.find((x) => x.day === day && x.project === project && x.model === model);
    if (!r) {
      r = { day, project, model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, requests: 0 };
      out.push(r);
    }
    r.input += u.input;
    r.output += u.output;
    r.cacheRead += u.cacheRead;
    r.cacheWrite += u.cacheWrite;
    r.cost += u.cost;
    r.requests += 1;
  }
  const oldest = dayKey(new Date(now.getTime() - HISTORY_DAYS * 86_400_000));
  return out.filter((r) => r.day >= oldest);
}

/** Lit l'historique stocké, en ignorant les entrées abîmées. */
export function parseHistory(raw: string | null): UsageRecord[] {
  try {
    const list = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter(
      (r) => r && typeof r.day === "string" && typeof r.project === "string" && typeof r.model === "string" && typeof r.cost === "number",
    );
  } catch {
    return [];
  }
}

/** Coût et tokens des `days` derniers jours, du plus ancien au plus récent (jours vides compris). */
export function dailyTotals(history: UsageRecord[], days: number, now = new Date()): { day: string; cost: number; tokens: number }[] {
  const out: { day: string; cost: number; tokens: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
    const rows = history.filter((r) => r.day === day);
    out.push({
      day,
      cost: rows.reduce((s, r) => s + r.cost, 0),
      tokens: rows.reduce((s, r) => s + r.input + r.output + r.cacheRead + r.cacheWrite, 0),
    });
  }
  return out;
}

/** Totaux regroupés par projet ou par modèle, du plus cher au moins cher. */
export function totalsBy(history: UsageRecord[], key: "project" | "model"): { name: string; cost: number; tokens: number; requests: number }[] {
  const map = new Map<string, { name: string; cost: number; tokens: number; requests: number }>();
  for (const r of history) {
    const t = map.get(r[key]) ?? { name: r[key], cost: 0, tokens: 0, requests: 0 };
    t.cost += r.cost;
    t.tokens += r.input + r.output + r.cacheRead + r.cacheWrite;
    t.requests += r.requests;
    map.set(r[key], t);
  }
  return [...map.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
}

/** Dépense du mois en cours (heure locale). */
export function monthSpend(history: UsageRecord[], now = new Date()): number {
  const month = dayKey(now).slice(0, 7);
  return history.filter((r) => r.day.startsWith(month)).reduce((s, r) => s + r.cost, 0);
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function historyCsv(history: UsageRecord[]): string {
  const header = ["day", "project", "model", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_usd", "requests"];
  const rows = [...history]
    .sort((a, b) => a.day.localeCompare(b.day) || a.project.localeCompare(b.project) || a.model.localeCompare(b.model))
    .map((r) => [r.day, r.project, r.model, r.input, r.output, r.cacheRead, r.cacheWrite, r.cost.toFixed(6), r.requests].map(csvCell).join(","));
  return [header.join(","), ...rows].join("\n") + "\n";
}

// ── Alertes ─────────────────────────────────────────────────────────────────

/** Vrai quand la valeur passe le seuil (et ne l'avait pas déjà passé). */
export const crossed = (before: number, after: number, threshold: number) => threshold > 0 && before < threshold && after >= threshold;
