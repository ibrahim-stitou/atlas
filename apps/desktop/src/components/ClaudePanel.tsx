import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { ask } from "@tauri-apps/plugin-dialog";
import { claude, type ClaudeEvent, type PermissionMode, type SessionInfo, type StreamMessage } from "../lib/ipc";
import { reloadCleanTabs, workspace } from "../lib/workspace";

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
  const [mode, setMode] = createSignal<PermissionMode>("default");
  const [input, setInput] = createSignal("");
  let scroller!: HTMLDivElement;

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
      if (e.kind === "message") handleMessage(e.data);
      else if (e.kind === "stderr") push({ kind: "error", text: e.line });
      else {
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
      await claude.start({ cwd: dir, resume: resume() || undefined, permissionMode: mode() });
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
    setStatus("stopped");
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
          <option value="default">Demander (refus auto)</option>
          <option value="acceptEdits">Accepter les modifications</option>
          <option value="plan">Plan uniquement</option>
        </select>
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

      <footer class="claude-input">
        <textarea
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
