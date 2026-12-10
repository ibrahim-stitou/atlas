import { settings } from "../lib/settings";
import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  claudeChanges,
  decide,
  forgetChanges,
  handleControl,
  initializeSession,
  interrupt,
  keepChange,
  observe,
  permissions,
  revertChange,
  sessionEnded,
  type PermissionRequest,
} from "../lib/claude";
import { claude, type ClaudeEvent, type PermissionMode, type SessionInfo, type StreamMessage } from "../lib/ipc";
import { baseName, relativeTo } from "../lib/paths";
import { askRequest, setAskRequest } from "../lib/ui";
import { reloadCleanTabs, setError, workspace } from "../lib/workspace";
import { setDiffTarget } from "./DiffView";

type Item =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; id: string; name: string; detail: string; status: "running" | "ok" | "error" }
  | { kind: "info"; text: string }
  | { kind: "error"; text: string };

type Status = "stopped" | "starting" | "idle" | "busy";

const TRUST_KEY = "lumen.trustedWorkspaces";

function isTrusted(dir: string): boolean {
  const list: string[] = JSON.parse(localStorage.getItem(TRUST_KEY) ?? "[]");
  return list.includes(dir);
}

function trust(dir: string) {
  const list: string[] = JSON.parse(localStorage.getItem(TRUST_KEY) ?? "[]");
  localStorage.setItem(TRUST_KEY, JSON.stringify([...new Set([...list, dir])]));
}

function toolDetail(input: Record<string, unknown>, root: string | null): string {
  const raw = input.file_path ?? input.path ?? input.command ?? input.pattern ?? input.url ?? input.description ?? "";
  let text = String(raw);
  if (root && text.startsWith(root)) text = text.slice(root.length).replace(/^[\\/]/, "");
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

export function ClaudePanel() {
  const [items, setItems] = createStore<Item[]>([]);
  const [status, setStatus] = createSignal<Status>("stopped");
  const [sessions, setSessions] = createSignal<SessionInfo[]>([]);
  const [resume, setResume] = createSignal<string>("");
  const [mode, setMode] = createSignal<PermissionMode>(settings["claude.permissionMode"]);
  const [input, setInput] = createSignal("");
  let scroller!: HTMLDivElement;
  let textarea!: HTMLTextAreaElement;

  // Index du message assistant en cours de streaming, et s'il a déjà reçu du texte.
  let streaming = -1;
  let streamedText = false;

  const push = (item: Item) => setItems(produce((list) => void list.push(item)));

  const refreshSessions = async () => {
    const dir = workspace();
    setSessions(dir ? await claude.sessions(dir).catch(() => []) : []);
  };

  createEffect(on(workspace, () => {
    void claude.stop();
    sessionEnded();
    forgetChanges();
    setStatus("stopped");
    setItems([]);
    setResume("");
    void refreshSessions();
  }));

  const handleMessage = (m: StreamMessage) => {
    const main = m.parent_tool_use_id == null;
    switch (m.type) {
      case "system":
        if (m.subtype === "init") setStatus((s) => (s === "starting" ? "idle" : s));
        else if (m.subtype === "api_retry") push({ kind: "info", text: "Nouvelle tentative de l'API…" });
        break;
      case "stream_event": {
        if (!main || !m.event) break;
        if (m.event.type === "message_start") {
          streaming = -1;
          streamedText = false;
        } else if (m.event.type === "content_block_delta" && m.event.delta?.type === "text_delta") {
          if (streaming < 0) {
            push({ kind: "assistant", text: "" });
            streaming = items.length - 1;
          }
          streamedText = true;
          const delta = m.event.delta.text ?? "";
          setItems(streaming, produce((it) => {
            if (it.kind === "assistant") it.text += delta;
          }));
        } else if (m.event.type === "content_block_stop") {
          streaming = -1;
        }
        break;
      }
      case "assistant": {
        if (!main || !Array.isArray(m.message?.content)) break;
        for (const block of m.message.content) {
          if (block.type === "tool_use") {
            const b = block as { id: string; name: string; input: Record<string, unknown> };
            push({ kind: "tool", id: b.id, name: b.name, detail: toolDetail(b.input, workspace()), status: "running" });
          } else if (block.type === "text" && !streamedText) {
            push({ kind: "assistant", text: (block as { text: string }).text });
          }
        }
        break;
      }
      case "user": {
        if (!Array.isArray(m.message?.content)) break;
        for (const block of m.message.content) {
          if (block.type !== "tool_result") continue;
          const b = block as { tool_use_id: string; is_error?: boolean };
          const i = items.findIndex((it) => it.kind === "tool" && it.id === b.tool_use_id);
          if (i < 0) continue;
          setItems(i, produce((it) => {
            if (it.kind === "tool") it.status = b.is_error ? "error" : "ok";
          }));
        }
        void reloadCleanTabs();
        break;
      }
      case "result": {
        setStatus("idle");
        if (m.is_error) push({ kind: "error", text: m.result ?? "La requête a échoué." });
        const cost = m.total_cost_usd != null ? ` · ~${m.total_cost_usd.toFixed(3)} $` : "";
        const secs = m.duration_ms != null ? ` · ${(m.duration_ms / 1000).toFixed(1)} s` : "";
        push({ kind: "info", text: `Terminé${secs}${cost}` });
        void reloadCleanTabs();
        break;
      }
    }
  };

  onMount(() => {
    const unlisten = claude.onEvent((e: ClaudeEvent) => {
      if (e.kind === "message") {
        if (handleControl(e.data)) return;
        observe(e.data);
        handleMessage(e.data);
      } else if (e.kind === "stderr") push({ kind: "error", text: e.line });
      else {
        sessionEnded();
        setStatus("stopped");
        void refreshSessions();
      }
    });
    // onCleanup doit être enregistré de façon synchrone, pas après un await.
    onCleanup(() => {
      void unlisten.then((stop) => stop());
      void claude.stop();
    });
  });

  createEffect(on(() => items.length, () => queueMicrotask(() => (scroller.scrollTop = scroller.scrollHeight))));

  const start = async (): Promise<boolean> => {
    const dir = workspace();
    if (!dir) return false;
    if (!isTrusted(dir)) {
      const ok = await ask(
        `Claude Code va s'exécuter dans :\n${dir}\n\nLes hooks (.claude/settings.json) et serveurs MCP (.mcp.json) de ce dossier seront chargés. Faites-vous confiance à ce dossier ?`,
        { title: "Lumen — confiance du dossier", kind: "warning", okLabel: "Faire confiance", cancelLabel: "Annuler" },
      );
      if (!ok) return false;
      trust(dir);
    }
    setStatus("starting");
    try {
      // « Accepter les modifications » est appliqué par Lumen, qui garde ainsi l'original de chaque fichier.
      await claude.start({ cwd: dir, resume: resume() || undefined, permissionMode: mode() === "acceptEdits" ? "default" : mode(),
        model: settings["claude.model"] || undefined,
      });
      await initializeSession(mode() === "acceptEdits");
      return true;
    } catch (e) {
      setStatus("stopped");
      push({ kind: "error", text: String(e) });
      return false;
    }
  };

  const send = async () => {
    const text = input().trim();
    if (!text || status() === "busy") return;
    if (status() === "stopped" && !(await start())) return;
    setInput("");
    push({ kind: "user", text });
    setStatus("busy");
    try {
      await claude.send(text);
    } catch (e) {
      setStatus("stopped");
      push({ kind: "error", text: String(e) });
    }
  };

  const stop = async () => {
    await claude.stop();
    sessionEnded();
    setStatus("stopped");
  };

  // Demandes venues de l'éditeur (sélection, diagnostic).
  createEffect(
    on(askRequest, (req) => {
      if (!req) return;
      setAskRequest(null);
      if (req.send && status() !== "busy" && status() !== "starting") {
        setInput(req.text);
        void send();
        return;
      }
      setInput((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${req.text}` : req.text));
      queueMicrotask(() => {
        textarea.focus();
        textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
        textarea.scrollTop = textarea.scrollHeight;
      });
    }),
  );

  const rel = (path: string) => relativeTo(workspace(), path);
  const permissionDetail = (p: PermissionRequest) => {
    const i = p.input;
    if (p.path) return rel(p.path);
    const raw = i.command ?? i.url ?? i.pattern ?? i.plan ?? i.prompt ?? i.description ?? "";
    const text = typeof raw === "string" ? raw : JSON.stringify(raw);
    return text.length > 600 ? `${text.slice(0, 597)}…` : text;
  };

  const sessionLabel = (s: SessionInfo) =>
    `${s.title ?? s.lastPrompt ?? s.id.slice(0, 8)} — ${new Date(s.updatedAt).toLocaleString()}`;

  return (
    <aside class="claude">
      <header class="claude-header">
        <strong>Claude</strong>
        <select
          value={resume()}
          disabled={status() !== "stopped"}
          onChange={(e) => setResume(e.currentTarget.value)}
          title="Reprendre une session Claude Code de ce dossier"
        >
          <option value="">Nouvelle conversation</option>
          <For each={sessions()}>{(s) => <option value={s.id}>{sessionLabel(s)}</option>}</For>
        </select>
        <select
          value={mode()}
          disabled={status() !== "stopped"}
          onChange={(e) => setMode(e.currentTarget.value as PermissionMode)}
          title="Mode de permissions"
        >
          <option value="default">Demander à chaque action</option>
          <option value="acceptEdits">Accepter les modifications</option>
          <option value="plan">Plan uniquement</option>
        </select>
        <Show when={status() === "busy"}>
          <button title="Interrompre la réponse en cours (la conversation continue)" onClick={() => void interrupt().catch(() => {})}>
            Interrompre
          </button>
        </Show>
        <Show when={status() !== "stopped"}>
          <button onClick={stop}>Arrêter</button>
        </Show>
      </header>

      <div class="claude-messages" ref={scroller}>
        <Show when={items.length === 0}>
          <p class="hint">
            Lumen utilise votre installation de Claude Code et la connexion que vous y avez faite. Rien n'est
            stocké par Lumen.
          </p>
        </Show>
        <For each={items}>
          {(item) => (
            <Switch>
              <Match when={item.kind === "user" && item}>{(it) => <div class="msg user">{it().text}</div>}</Match>
              <Match when={item.kind === "assistant" && item}>
                {(it) => <div class="msg assistant">{it().text}</div>}
              </Match>
              <Match when={item.kind === "tool" && item}>
                {(it) => (
                  <div class={`msg tool ${it().status}`}>
                    <span class="tool-name">{it().name}</span> {it().detail}
                  </div>
                )}
              </Match>
              <Match when={item.kind === "info" && item}>{(it) => <div class="msg info">{it().text}</div>}</Match>
              <Match when={item.kind === "error" && item}>{(it) => <div class="msg error">{it().text}</div>}</Match>
            </Switch>
          )}
        </For>
      </div>

      <Show when={claudeChanges.length > 0}>
        <div class="claude-changes">
          <div class="claude-changes-head">
            <span>
              Modifié par Claude ({claudeChanges.length})
            </span>
            <span class="spacer" />
            <button title="Garder toutes les modifications" onClick={() => [...claudeChanges].forEach(keepChange)}>
              Tout garder
            </button>
            <button
              title="Rétablir tous les fichiers tels qu'avant Claude"
              onClick={async () => {
                const ok = await ask(`Annuler les modifications de Claude dans ${claudeChanges.length} fichier(s) ?`, {
                  title: "Lumen",
                  kind: "warning",
                  okLabel: "Tout annuler",
                  cancelLabel: "Garder",
                });
                if (!ok) return;
                for (const p of [...claudeChanges]) await revertChange(p).catch((e) => setError(String(e)));
              }}
            >
              Tout annuler
            </button>
          </div>
          <For each={claudeChanges}>
            {(path) => (
              <div class="claude-change" title={path} onClick={() => setDiffTarget({ kind: "claude", path })}>
                <span class="claude-change-name">{baseName(path)}</span>
                <span class="claude-change-dir">{rel(path).split("/").slice(0, -1).join("/")}</span>
                <span class="spacer" />
                <button class="icon" title="Garder" onClick={(e) => (e.stopPropagation(), keepChange(path))}>
                  ✓
                </button>
                <button
                  class="icon"
                  title="Annuler (rétablir l'original)"
                  onClick={(e) => {
                    e.stopPropagation();
                    void revertChange(path).catch((err) => setError(String(err)));
                  }}
                >
                  ↺
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <For each={permissions}>
        {(p) => (
          <div class="claude-permission">
            <div class="claude-permission-title">
              Claude demande : <strong>{p.title}</strong>
            </div>
            <Show when={permissionDetail(p)}>
              <pre class="claude-permission-detail">{permissionDetail(p)}</pre>
            </Show>
            <Show when={p.description}>
              <div class="muted">{p.description}</div>
            </Show>
            <div class="claude-permission-actions">
              <Show when={p.path && p.tool !== "NotebookEdit"}>
                <button onClick={() => setDiffTarget({ kind: "proposed", path: p.path!, request: p.id })}>Voir la modification</button>
              </Show>
              <button class="primary" onClick={() => void decide(p.id, "allow")}>
                Autoriser
              </button>
              <Show when={p.suggestions}>
                <button title="Autoriser et ne plus demander pour ce type d'action pendant la session" onClick={() => void decide(p.id, "always")}>
                  Toujours
                </button>
              </Show>
              <button onClick={() => void decide(p.id, "deny")}>Refuser</button>
            </div>
          </div>
        )}
      </For>

      <footer class="claude-input">
        <textarea
          ref={textarea}
          placeholder={workspace() ? "Demandez à Claude… (Entrée pour envoyer)" : "Ouvrez un dossier pour commencer"}
          disabled={!workspace() || status() === "busy" || status() === "starting"}
          value={input()}
          onInput={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <span class="claude-status">{{ stopped: "Arrêté", starting: "Démarrage…", idle: "Prêt", busy: "Claude travaille…" }[status()]}</span>
      </footer>
    </aside>
  );
}
