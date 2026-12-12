// Processus Claude Code d'assistance (hors conversation du panneau) : complétion en ligne,
// réécriture Ctrl+K, textes courts. Mesures (Haiku, sans outils ni réglages) : démarrage
// ~0,5 s, réponse ~1 s une fois chaud, ~0,00002 $ par complétion grâce au cache de prompt.
//
// Un processus garde l'historique de ses requêtes : on le remplace après quelques requêtes
// (le suivant est lancé à l'avance), pour que le contexte et le coût ne grossissent pas.
import { assist, type AssistKind, type ClaudeEvent } from "./ipc";

let nextChannel = 0;
let nextRequest = 0;

interface Request {
  prompt: string;
  onText?: (text: string) => void;
  resolve: (text: string | null) => void;
  reject: (error: Error) => void;
  text: string;
  cancelled: boolean;
}

const workers = new Map<string, Worker>();
let listening: Promise<unknown> | null = null;

function listen() {
  listening ??= assist
    .reset()
    .catch(() => {})
    .then(() => assist.onEvent(({ channel, event }) => workers.get(channel)?.handle(event)));
  return listening;
}

class Worker {
  readonly channel: string;
  uses = 0;
  dead = false;
  private current: Request | null = null;
  private queue: Request[] = [];
  private stderr: string[] = [];
  readonly started: Promise<void>;

  constructor(
    readonly kind: AssistKind,
    cwd: string,
    model: string,
  ) {
    this.channel = `${kind}-${nextChannel++}`;
    workers.set(this.channel, this);
    this.started = listen()
      .then(() => assist.start(this.channel, { cwd, kind, model: model || undefined }))
      .catch((e) => {
        this.die(new Error(String(e)));
        throw e;
      });
    this.started.catch(() => {});
  }

  get idle() {
    return !this.current && this.queue.length === 0;
  }

  run(prompt: string, onText?: (text: string) => void): { promise: Promise<string | null>; cancel: () => void } {
    let request!: Request;
    const promise = new Promise<string | null>((resolve, reject) => {
      request = { prompt, onText, resolve, reject, text: "", cancelled: false };
    });
    this.uses++;
    this.queue.push(request);
    void this.pump();
    const cancel = () => {
      if (request.cancelled) return;
      request.cancelled = true;
      const queued = this.queue.indexOf(request);
      if (queued >= 0) {
        this.queue.splice(queued, 1);
        request.resolve(null);
      } else if (this.current === request) {
        // La réponse en cours s'arrête ; son résultat (vide) libère le processus.
        void assist.interrupt(this.channel, `atlas-assist-${nextRequest++}`).catch(() => {});
      }
    };
    return { promise, cancel };
  }

  private async pump() {
    if (this.current || this.dead) return;
    const request = this.queue.shift();
    if (!request) return;
    this.current = request;
    try {
      await this.started;
      await assist.send(this.channel, request.prompt);
    } catch (e) {
      this.die(new Error(String(e)));
    }
  }

  handle(event: ClaudeEvent) {
    if (event.kind === "stderr") {
      this.stderr = [...this.stderr.slice(-4), event.line];
      return;
    }
    if (event.kind === "exited") {
      const detail = this.stderr.join("\n").trim();
      return this.die(new Error(detail ? `Claude Code s'est arrêté : ${detail}` : "Claude Code s'est arrêté"));
    }
    const m = event.data as any;
    const request = this.current;
    if (!request) return;
    if (m.type === "stream_event" && m.event?.type === "content_block_delta" && m.event.delta?.type === "text_delta") {
      request.text += m.event.delta.text;
      if (!request.cancelled) request.onText?.(request.text);
    } else if (m.type === "result") {
      this.current = null;
      if (request.cancelled) request.resolve(null);
      else if (m.is_error) request.reject(new Error(typeof m.result === "string" && m.result ? m.result : "erreur de Claude Code"));
      else request.resolve(typeof m.result === "string" ? m.result : request.text);
      void this.pump();
    }
  }

  private die(error: Error) {
    if (this.dead) return;
    this.dead = true;
    workers.delete(this.channel);
    for (const r of [this.current, ...this.queue]) r?.reject(error);
    this.current = null;
    this.queue = [];
  }

  stop() {
    this.dead = true;
    workers.delete(this.channel);
    for (const r of [this.current, ...this.queue]) r?.resolve(null);
    this.current = null;
    this.queue = [];
    void assist.stop(this.channel).catch(() => {});
  }
}

export interface AssistConfig {
  cwd: string;
  model: string;
}

/** Processus d'un type de tâche, renouvelés tous les `maxUses` requêtes. */
export class AssistPool {
  private active: Worker | null = null;
  private spare: Worker | null = null;
  private config: AssistConfig | null = null;

  constructor(
    private readonly kind: AssistKind,
    private readonly maxUses: number,
  ) {}

  /** Lance le processus à l'avance (ex. à l'activation de la fonction). */
  warm(config: AssistConfig) {
    this.configure(config);
    this.active ??= new Worker(this.kind, config.cwd, config.model);
  }

  /** Envoie une requête ; `cancel` l'abandonne (la promesse renvoie alors null). */
  run(config: AssistConfig, prompt: string, onText?: (text: string) => void) {
    this.configure(config);
    if (!this.active || this.active.dead || this.active.uses >= this.maxUses) {
      const retired = this.active;
      this.active = this.spare && !this.spare.dead ? this.spare : new Worker(this.kind, config.cwd, config.model);
      this.spare = null;
      if (retired && !retired.dead) retireWhenIdle(retired);
    }
    // Remplaçant lancé avant d'en avoir besoin : pas d'attente au changement.
    if (!this.spare && this.active.uses >= this.maxUses - 2) this.spare = new Worker(this.kind, config.cwd, config.model);
    return this.active.run(prompt, onText);
  }

  /** Arrête les processus (fonction désactivée, dossier ou modèle changé). */
  dispose() {
    this.active?.stop();
    this.spare?.stop();
    this.active = this.spare = null;
    this.config = null;
  }

  private configure(config: AssistConfig) {
    if (this.config && (this.config.cwd !== config.cwd || this.config.model !== config.model)) this.dispose();
    this.config = config;
  }
}

function retireWhenIdle(worker: Worker) {
  const check = () => (worker.idle || worker.dead ? worker.stop() : setTimeout(check, 500));
  check();
}
