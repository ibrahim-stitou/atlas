import { settings } from "../lib/settings";
import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { ask } from "@tauri-apps/plugin-dialog";
import { reviewProjectServers } from "./McpSheet";
import {
  claudeChanges,
  clearTodos,
  decide,
  EFFORT_LEVELS,
  models,
  setMcpSheetOpen,
  setSessionModel,
  slashCommands,
  todos,
  forgetChanges,
  handleControl,
  initializeSession,
  interrupt,
  keepChange,
  observe,
  permissions,
  revertChange,
  sessionAction,
  sessionEnded,
  setSessionAction,
  setSessionSheetOpen,
  setStats,
  type PermissionRequest,
} from "../lib/claude";
import { authStatus, refreshAuth } from "../lib/claudeAccount";
import { ClaudeConnect } from "./ClaudeConnect";
import { filterCommands, mentionQuery, mentionText, slashQuery, splitCodeBlocks, typedText, withContext } from "../lib/claudeLogic";
import { applySnippet } from "../lib/inlineEdit";
import {
  claude,
  fs,
  type ClaudeEvent,
  type ImageAttachment,
  type PermissionMode,
  type SessionInfo,
  type StreamMessage,
  type TranscriptItem,
} from "../lib/ipc";
import { type MentionOption, mentionOptions, resolveMentions } from "../lib/mentions";
import { notifyInfo, notifyWarning } from "../lib/notify";
import { claudePluginDirs } from "../lib/extensions";
import { agentChecks, checkRun, clearAgentChecks, projectFiles, runAgentChecks } from "../lib/agentChecks";
import { checksPrompt } from "../lib/extensionsLogic";
import { baseName, relativeTo } from "../lib/paths";
import { askRequest, openPick, promptText, setAskRequest } from "../lib/ui";
import { insertAtCursor, openFile, reloadCleanTabs, setError, withView, workspace } from "../lib/workspace";
import { setDiffTarget } from "./DiffView";
import { History, Pencil } from "./Icons";
import { doneCount } from "../lib/claudeTodos";
import { memoryFiles } from "../lib/claudeMemory";
import { homeDir } from "@tauri-apps/api/path";
import { t } from "../lib/i18n";
import { appendOutput } from "../lib/output";

/** Image collée, en attente d'envoi. */
interface PastedImage extends ImageAttachment {
  url: string;
}

const MAX_IMAGES = 5;
/** Taille maximale d'une image encodée en base64 (environ 5 Mo d'image). */
const MAX_IMAGE_BASE64 = Math.floor((5 * 1024 * 1024 * 4) / 3);
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// Noms donnés aux conversations dans Atlas (Claude Code n'a pas de champ prévu pour ça).
const NAMES_KEY = "atlas.sessionNames";
const sessionNames = (): Record<string, string> => JSON.parse(localStorage.getItem(NAMES_KEY) ?? "{}");
function renameSession(id: string, name: string) {
  const names = sessionNames();
  if (name) names[id] = name;
  else delete names[id];
  localStorage.setItem(NAMES_KEY, JSON.stringify(names));
}

function readImage(file: File): Promise<PastedImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ url, mediaType: file.type, data: url.slice(url.indexOf(",") + 1) });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Réponse de Claude : texte, et blocs de code avec Copier / Insérer / Appliquer. */
function AssistantText(props: { text: string }) {
  const [copied, setCopied] = createSignal(-1);
  const withEditor = (run: (v: import("@codemirror/view").EditorView) => void) => {
    let found = false;
    withView((v) => {
      found = true;
      run(v);
    });
    if (!found) notifyInfo("Ouvrez un fichier dans l'éditeur d'abord.");
  };
  return (
    <div class="msg assistant">
      <For each={splitCodeBlocks(props.text)}>
        {(segment, i) =>
          segment.kind === "text" ? (
            <div class="msg-text">{segment.text}</div>
          ) : (
            <div class="code-block">
              <div class="code-head">
                <span class="code-lang">{segment.lang || "code"}</span>
                <span class="spacer" />
                <button
                  title={t("Copier le code")}
                  onClick={() =>
                    void navigator.clipboard.writeText(segment.code).then(() => {
                      setCopied(i());
                      setTimeout(() => setCopied(-1), 1200);
                    })
                  }
                >
                  {copied() === i() ? "Copié" : "Copier"}
                </button>
                <button
                  title={t("Insérer à la place de la sélection de l'éditeur")}
                  onClick={() => insertAtCursor(segment.code) || notifyInfo("Ouvrez un fichier dans l'éditeur d'abord.")}
                >
                  Insérer
                </button>
                <Show when={segment.closed}>
                  <button
                    title={t("Claude intègre ce code au fichier ouvert (ou à la sélection) ; vous revoyez le diff dans l'éditeur")}
                    onClick={() => withEditor((v) => applySnippet(v, segment.code, segment.lang))}
                  >
                    Appliquer
                  </button>
                </Show>
              </div>
              <pre>
                <code>{segment.code}</code>
              </pre>
            </div>
          )
        }
      </For>
    </div>
  );
}

type Item =
  | { kind: "user"; text: string; images?: string[] }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; id: string; name: string; detail: string; status: "running" | "ok" | "error" }
  | { kind: "info"; text: string }
  | { kind: "error"; text: string };

type Status = "stopped" | "starting" | "idle" | "busy";

const TRUST_KEY = "atlas.trustedWorkspaces";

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
  // Modèle et effort de la conversation en cours (par défaut : ceux des paramètres).
  const [model, setModel] = createSignal(settings["claude.model"] || "default");
  const [effort, setEffort] = createSignal<string>(settings["claude.effort"]);
  const [todosOpen, setTodosOpen] = createSignal(true);
  const modelInfo = () => models().find((m) => m.value === model());
  const effortLevels = () => {
    const info = modelInfo();
    if (info && !info.supportsEffort) return [];
    return info?.supportedEffortLevels?.length ? info.supportedEffortLevels : [...EFFORT_LEVELS];
  };
  const EFFORT_LABELS: Record<string, string> = {
    low: "Faible",
    medium: "Moyen",
    high: "Élevé",
    xhigh: "Très élevé",
    max: "Maximal",
  };
  const [input, setInput] = createSignal("");
  const [images, setImages] = createSignal<PastedImage[]>([]);
  const [mention, setMention] = createSignal<{ start: number; query: string; options: MentionOption[]; index: number; slash?: boolean } | null>(null);
  // Session de la conversation en cours (message d'initialisation), pour la renommer ou la poursuivre.
  const [currentSession, setCurrentSession] = createSignal("");
  const [names, setNames] = createSignal(sessionNames());
  // Écran de connexion ouvert à la demande (il s'affiche seul si Claude Code n'est pas prêt).
  const [accountOpen, setAccountOpen] = createSignal(false);
  const needsLogin = () => {
    const a = authStatus();
    return !!a && (!a.installed || !a.loggedIn);
  };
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
    setCurrentSession("");
    setImages([]);
    clearTodos();
    void refreshSessions();
  }));

  const handleMessage = (m: StreamMessage) => {
    const main = m.parent_tool_use_id == null;
    switch (m.type) {
      case "system":
        if (m.subtype === "init") {
          setStatus((s) => (s === "starting" ? "idle" : s));
          if (m.session_id) setCurrentSession(m.session_id);
        }
        else if (m.subtype === "api_retry") push({ kind: "info", text: "Nouvelle tentative de l'API…" });
        else if (m.subtype === "status" && (m as any).status === "compacting") push({ kind: "info", text: t("Compaction de la conversation…") });
        else if (m.subtype === "compact_boundary") {
          const meta = (m as any).compact_metadata ?? {};
          push({
            kind: "info",
            text: typeof meta.pre_tokens === "number" && typeof meta.post_tokens === "number"
              ? t("Conversation compactée : {pre} → {post} jetons.", { pre: meta.pre_tokens.toLocaleString(), post: meta.post_tokens.toLocaleString() })
              : t("Conversation compactée."),
          });
        }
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
        // Vérifications des extensions sur le lot, à chaque fin de tour qui l'a laissé non vide.
        if (claudeChanges.length && agentChecks().length) void runAgentChecks([...claudeChanges]);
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
      } else if (e.kind === "stderr") {
        push({ kind: "error", text: e.line });
        appendOutput("Claude", e.line);
      } else {
        appendOutput("Claude", t("Processus claude terminé (code {code}).", { code: String(e.code ?? "?") }));
        sessionEnded();
        setStatus("stopped");
        // Le prochain message poursuit la conversation affichée.
        if (currentSession()) setResume(currentSession());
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
        { title: "Atlas — confiance du dossier", kind: "warning", okLabel: "Faire confiance", cancelLabel: "Annuler" },
      );
      if (!ok) return false;
      trust(dir);
    }
    setStatus("starting");
    try {
      // « Accepter les modifications » est appliqué par Atlas, qui garde ainsi l'original de chaque fichier.
      await reviewProjectServers(dir);
      await claude.start({ cwd: dir, resume: resume() || undefined, permissionMode: mode() === "acceptEdits" ? "default" : mode(),
        model: model() === "default" ? undefined : model(),
        effort: effortLevels().includes(effort()) ? effort() : undefined,
        pluginDirs: claudePluginDirs(),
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
    const pasted = images();
    if ((!text && !pasted.length) || status() === "busy") return;
    const { blocks, missing } = await resolveMentions(text);
    if (missing.length) notifyWarning(`Mentions sans contenu : ${missing.join(", ")}`);
    if (status() === "stopped" && !(await start())) return;
    setInput("");
    setImages([]);
    setMention(null);
    const shown = blocks.length ? `${text}\n\n(contexte joint : ${blocks.length} élément${blocks.length > 1 ? "s" : ""})` : text;
    push({ kind: "user", text: shown, images: pasted.map((i) => i.url) });
    setStatus("busy");
    try {
      await claude.send(
        withContext(text || "Voici une image.", blocks),
        pasted.map(({ mediaType, data }) => ({ mediaType, data })),
      );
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

  // ── Actions de session : compacter, redémarrer en reprenant, repartir de zéro ──

  const compact = async (instruction?: string) => {
    if (status() === "busy" || status() === "starting") return notifyWarning(t("Attendez la fin de la réponse en cours pour compacter."));
    if (!shownSession()) return notifyInfo(t("Rien à compacter : la conversation est vide."));
    if (status() === "stopped" && !(await start())) return;
    setStatus("busy");
    try {
      await claude.send(instruction ? `/compact ${instruction}` : "/compact");
    } catch (e) {
      setStatus("stopped");
      push({ kind: "error", text: String(e) });
    }
  };

  const restart = async () => {
    const id = currentSession() || resume();
    await stop();
    setResume(id);
    if (!(await start())) return;
    // Claude Code n'envoie son message d'initialisation qu'au premier message : prêt dès maintenant.
    setStatus((st) => (st === "starting" ? "idle" : st));
    push({ kind: "info", text: t("Claude Code redémarré : la conversation continue.") });
  };

  /** Modèle : appliqué à chaud au processus en cours, sinon au prochain lancement. */
  const chooseModel = async (value: string) => {
    setModel(value);
    if (!effortLevels().includes(effort())) setEffort("");
    if (status() !== "idle") return;
    try {
      await setSessionModel(value);
      push({ kind: "info", text: t("Modèle de la conversation : {name}.", { name: modelInfo()?.displayName ?? value }) });
    } catch (e) {
      push({ kind: "error", text: String(e) });
    }
  };

  /** Effort : Claude Code ne le change qu'au lancement, d'où un redémarrage sur la même session. */
  const chooseEffort = async (value: string) => {
    setEffort(value);
    if (status() === "idle") await restart();
  };

  /** Mémoire de Claude : CLAUDE.md du projet, consignes personnelles, mémoire automatique. */
  const openMemory = async () => {
    const dir = workspace();
    if (!dir) return;
    const files = memoryFiles(dir, await homeDir());
    const exists = await Promise.all(files.map((f) => fs.readFile(f.path).then(() => true, () => false)));
    const items: { id: string; label: string; detail: string }[] = files
      .filter((f, i) => exists[i] || !f.onlyIfExists)
      .map((f) => ({
        id: f.id,
        label: t(f.label),
        detail: exists[files.indexOf(f)] ? t(f.detail) : `${t(f.detail)} · ${t("à créer")}`,
      }));
    if (!exists[0]) items.push({ id: "init", label: t("Générer CLAUDE.md avec Claude (/init)"), detail: t("Claude analyse le projet et rédige les consignes") });
    openPick({
      placeholder: t("Mémoire de Claude, lue au démarrage de chaque session"),
      items,
      onAccept: async (id) => {
        if (id === "init") {
          setInput("/init");
          queueMicrotask(() => textarea.focus());
          return;
        }
        const file = files.find((f) => f.id === id)!;
        try {
          if (!exists[files.indexOf(file)]) {
            for (const d of file.dirs) {
              const cut = Math.max(d.lastIndexOf("\\"), d.lastIndexOf("/"));
              await fs.listDir(d).catch(() => fs.createDir(d.slice(0, cut), d.slice(cut + 1)));
            }
            await fs.writeFile(file.path, file.template);
          }
          await openFile(file.path);
          if (status() !== "stopped") notifyInfo(t("Claude Code relit sa mémoire au démarrage : redémarrez la session (fiche Session) pour appliquer vos changements."));
        } catch (e) {
          notifyWarning(String(e));
        }
      },
    });
  };

  const reset = async () => {
    if (status() === "busy") {
      const ok = await ask(t("Une réponse est en cours. L'arrêter et repartir d'une nouvelle session ?"), {
        title: "Atlas", kind: "warning", okLabel: t("Nouvelle session"), cancelLabel: t("Annuler"),
      });
      if (!ok) return;
    }
    await stop();
    // Contexte et autorisations « toujours » vivent dans le processus : ils partent avec lui.
    setItems([]);
    setResume("");
    setCurrentSession("");
    setStats(null);
    clearTodos();
    void refreshSessions();
  };

  createEffect(
    on(sessionAction, (action) => {
      if (!action) return;
      setSessionAction(null);
      if (action.kind === "compact") void compact(action.instruction);
      else if (action.kind === "restart") void restart();
      else if (action.kind === "start") {
        if (status() === "stopped")
          void start().then((ok) => ok && setStatus((st) => (st === "starting" ? "idle" : st)));
      } else void reset();
    }),
  );

  // ── Historique : recherche (palette), reprise avec les messages passés, renommage ──

  const lastPrompt = (s: SessionInfo) => (s.lastPrompt ? typedText(s.lastPrompt).trim() : null);
  const sessionName = (s: SessionInfo) => names()[s.id] ?? s.title ?? lastPrompt(s) ?? s.id.slice(0, 8);
  const shownSession = () => resume() || currentSession();
  const shownName = () => {
    const id = shownSession();
    if (!id) return t("Nouvelle conversation");
    const s = sessions().find((x) => x.id === id);
    return names()[id] ?? (s ? sessionName(s) : "Conversation en cours");
  };

  const fromTranscript = (t: TranscriptItem): Item =>
    t.kind === "tool"
      ? { kind: "tool", id: "", name: t.name, detail: toolDetail({ path: t.detail }, workspace()), status: "ok" }
      : t.kind === "user"
        ? { kind: "user", text: typedText(t.text) }
        : t;

  const openSession = async (id: string) => {
    clearTodos();
    setResume(id);
    setCurrentSession(id);
    setItems([]);
    const dir = workspace();
    if (!id || !dir) return;
    const list = await claude.transcript(dir, id).catch(() => [] as TranscriptItem[]);
    setItems(list.map(fromTranscript));
    push({ kind: "info", text: "Conversation reprise : votre prochain message la poursuit." });
  };

  const showHistory = async () => {
    await refreshSessions();
    openPick({
      placeholder: "Rechercher une conversation de ce dossier",
      current: shownSession() || "new",
      items: [
        { id: "new", label: t("Nouvelle conversation") },
        ...sessions().map((s) => ({
          id: s.id,
          label: sessionName(s),
          detail: `${new Date(s.updatedAt).toLocaleString()}${lastPrompt(s) && lastPrompt(s) !== sessionName(s) ? ` · ${lastPrompt(s)}` : ""}`,
        })),
      ],
      onAccept: (id) => void openSession(id === "new" ? "" : id),
    });
  };

  const rename = async () => {
    const id = shownSession();
    if (!id) return;
    const name = await promptText("Nom de la conversation (vide : titre de Claude)", names()[id] ?? shownName());
    if (name === null) return;
    renameSession(id, name.trim());
    setNames(sessionNames());
  };

  // ── Mentions : liste proposée après un @ ──

  const updateMention = () => {
    const before = textarea.value.slice(0, textarea.selectionStart);
    const slash = slashQuery(before);
    if (slash) {
      const options = filterCommands(slashCommands(), slash.query).map((c) => ({
        name: c.name,
        detail: [c.argumentHint, c.description].filter(Boolean).join(" · "),
        special: true,
      }));
      return setMention(options.length ? { ...slash, options, index: 0, slash: true } : null);
    }
    const q = mentionQuery(before);
    if (!q) return setMention(null);
    void mentionOptions(q.query).then((options) => {
      const now = mentionQuery(textarea.value.slice(0, textarea.selectionStart));
      if (now?.start === q.start && now.query === q.query) setMention(options.length ? { ...q, options, index: 0 } : null);
    });
  };

  const chooseMention = (option: MentionOption) => {
    const m = mention();
    if (!m) return;
    const caret = textarea.selectionStart;
    const value = input();
    const inserted = m.slash ? `/${option.name} ` : option.argument ? `@${option.name}:` : mentionText(option.name);
    setInput(value.slice(0, m.start) + inserted + value.slice(caret));
    setMention(null);
    queueMicrotask(() => {
      textarea.focus();
      textarea.selectionStart = textarea.selectionEnd = m.start + inserted.length;
    });
  };

  const onPaste = async (e: ClipboardEvent) => {
    const files = [...(e.clipboardData?.items ?? [])]
      .filter((i) => i.kind === "file" && IMAGE_TYPES.includes(i.type))
      .map((i) => i.getAsFile())
      .filter((f): f is File => !!f);
    if (!files.length) return;
    e.preventDefault();
    for (const file of files) {
      if (images().length >= MAX_IMAGES) {
        notifyWarning(`${MAX_IMAGES} images au plus par message.`);
        break;
      }
      const image = await readImage(file).catch(() => null);
      if (!image || image.data.length > MAX_IMAGE_BASE64) {
        notifyWarning("Image ignorée : 5 Mo au plus (PNG, JPEG, GIF ou WebP).");
        continue;
      }
      setImages((list) => [...list, image]);
    }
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

  // ── Vérifications des extensions sur le lot ──
  const batchFiles = () => new Set(projectFiles(claudeChanges));
  const visibleResults = () => (checkRun()?.results ?? []).map((r) => ({ title: r.check.title, findings: r.findings.filter((f) => batchFiles().has(f.path)) }));
  const checksText = () => checksPrompt(visibleResults());
  const findingsOf = (path: string) => {
    const p = rel(path);
    return visibleResults().reduce((n, r) => n + r.findings.filter((f) => f.path === p).length, 0);
  };
  const askFix = () => {
    setInput(checksText());
    queueMicrotask(() => {
      textarea.focus();
      textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
    });
  };
  createEffect(on(() => claudeChanges.length, (n) => n === 0 && clearAgentChecks(), { defer: true }));
  const permissionDetail = (p: PermissionRequest) => {
    const i = p.input;
    if (p.path) return rel(p.path);
    const raw = i.command ?? i.url ?? i.pattern ?? i.plan ?? i.prompt ?? i.description ?? "";
    const text = typeof raw === "string" ? raw : JSON.stringify(raw);
    return text.length > 600 ? `${text.slice(0, 597)}…` : text;
  };

  return (
    <aside class="claude">
      <header class="claude-header">
        <strong>Claude</strong>
        <div class="claude-session">
          <button
            class="claude-session-pick"
            disabled={status() !== "stopped" || !workspace()}
            onClick={() => void showHistory()}
            title={status() === "stopped" ? "Historique des conversations de ce dossier : rechercher, reprendre" : "Arrêtez la conversation pour en changer"}
          >
            <History size={13} />
            <span>{shownName()}</span>
          </button>
          <Show when={shownSession()}>
            <button class="icon" title={t("Renommer la conversation")} onClick={() => void rename()}>
              <Pencil size={12} />
            </button>
          </Show>
        </div>
        <select
          value={mode()}
          disabled={status() !== "stopped"}
          onChange={(e) => setMode(e.currentTarget.value as PermissionMode)}
          title={t("Mode de permissions")}
        >
          <option value="default">{t("Demander à chaque action")}</option>
          <option value="acceptEdits">{t("Accepter les modifications")}</option>
          <option value="plan">{t("Plan uniquement")}</option>
        </select>
        <Show when={status() === "busy"}>
          <button title={t("Interrompre la réponse en cours (la conversation continue)")} onClick={() => void interrupt().catch(() => {})}>
            Interrompre
          </button>
        </Show>
        <Show when={status() !== "stopped"}>
          <button onClick={stop}>{t("Arrêter")}</button>
        </Show>
        <button title={t("Serveurs MCP : état, activation, ajout")} onClick={() => setMcpSheetOpen(true)}>
          MCP
        </button>
        <button title={t("Mémoire de Claude : CLAUDE.md du projet, consignes personnelles, mémoire automatique")} onClick={() => void openMemory()}>
          {t("Mémoire")}
        </button>
        <button title={t("Fiche Session : contexte, consommation, quota (compacter, redémarrer)")} onClick={() => setSessionSheetOpen(true)}>
          {t("Session")}
        </button>
        <button
          title={t("Connexion de Claude Code : méthode, compte, test")}
          classList={{ on: accountOpen() || needsLogin() }}
          onClick={() => {
            setAccountOpen((v) => !v);
            void refreshAuth();
          }}
        >
          {t("Compte")}
        </button>
      </header>
      <Show when={accountOpen() || needsLogin()}>
        <ClaudeConnect onClose={() => setAccountOpen(false)} />
      </Show>

      <div class="claude-messages" ref={scroller}>
        <Show when={items.length === 0}>
          <p class="hint">
            {t("Atlas utilise votre installation de Claude Code et la connexion que vous y avez faite. Rien n'est stocké par Atlas.")}
          </p>
        </Show>
        <For each={items}>
          {(item) => (
            <Switch>
              <Match when={item.kind === "user" && item}>
                {(it) => (
                  <div class="msg user">
                    <Show when={it().images?.length}>
                      <div class="msg-images">
                        <For each={it().images}>{(url) => <img src={url} alt="Image jointe" />}</For>
                      </div>
                    </Show>
                    {it().text}
                  </div>
                )}
              </Match>
              <Match when={item.kind === "assistant" && item}>{(it) => <AssistantText text={it().text} />}</Match>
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
            <Show when={agentChecks().length}>
              <button
                title={`Vérifications des extensions : ${agentChecks().map((c) => c.title).join(", ")}`}
                disabled={checkRun()?.running}
                onClick={() => void runAgentChecks([...claudeChanges])}
              >
                Vérifier
              </button>
            </Show>
            <button title={t("Garder toutes les modifications")} onClick={() => [...claudeChanges].forEach(keepChange)}>
              Tout garder
            </button>
            <button
              title={t("Rétablir tous les fichiers tels qu'avant Claude")}
              onClick={async () => {
                const ok = await ask(`Annuler les modifications de Claude dans ${claudeChanges.length} fichier(s) ?`, {
                  title: "Atlas",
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
          <Show when={checkRun()}>
            {(run) => (
              <div class="claude-checks">
                <Show when={!run().running} fallback={<div class="claude-check muted">{t("Vérifications en cours…")}</div>}>
                  <For each={run().results}>
                    {(r) => {
                      const findings = () => r.findings.filter((f) => batchFiles().has(f.path));
                      return (
                        <>
                          <div class="claude-check" classList={{ failed: !!r.error || findings().some((f) => f.severity === "error") }} title={r.check.extensionName}>
                            <span class="claude-check-mark">{r.error ? "!" : findings().length ? "⚠" : "✓"}</span>
                            <span class="claude-check-title">{r.check.title}</span>
                            <span class="muted">
                              {r.error ?? (findings().length ? `${findings().length} constat${findings().length > 1 ? "s" : ""}` : "rien à signaler")}
                            </span>
                          </div>
                          <For each={findings()}>
                            {(f) => (
                              <div
                                class={`claude-finding ${f.severity}`}
                                title={`${f.path}${f.line !== undefined ? `:${f.line + 1}` : ""} : ${f.message}`}
                                onClick={() => void openFile(`${workspace()}/${f.path}`, f.line !== undefined ? { line: f.line + 1 } : undefined)}
                              >
                                <span class="claude-finding-where">
                                  {baseName(f.path)}
                                  {f.line !== undefined ? `:${f.line + 1}` : ""}
                                </span>
                                <span class="claude-finding-message">{f.message}</span>
                              </div>
                            )}
                          </For>
                        </>
                      );
                    }}
                  </For>
                  <Show when={checksText()}>
                    <button class="claude-checks-fix" title={t("Préparer, dans le champ de saisie, une demande de correction à Claude")} onClick={askFix}>
                      Demander une correction
                    </button>
                  </Show>
                </Show>
              </div>
            )}
          </Show>
          <For each={claudeChanges}>
            {(path) => (
              <div class="claude-change" title={path} onClick={() => setDiffTarget({ kind: "claude", path })}>
                <span class="claude-change-name">{baseName(path)}</span>
                <span class="claude-change-dir">{rel(path).split("/").slice(0, -1).join("/")}</span>
                <span class="spacer" />
                <Show when={findingsOf(path)}>
                  <span class="claude-change-findings" title={t("Constats des vérifications")}>
                    {findingsOf(path)}
                  </span>
                </Show>
                <button class="icon" title={t("Garder")} onClick={(e) => (e.stopPropagation(), keepChange(path))}>
                  ✓
                </button>
                <button
                  class="icon"
                  title={t("Annuler (rétablir l'original)")}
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
                <button onClick={() => setDiffTarget({ kind: "proposed", path: p.path!, request: p.id })}>{t("Voir la modification")}</button>
              </Show>
              <button class="primary" onClick={() => void decide(p.id, "allow")}>
                Autoriser
              </button>
              <Show when={p.suggestions}>
                <button title={t("Autoriser et ne plus demander pour ce type d'action pendant la session")} onClick={() => void decide(p.id, "always")}>
                  Toujours
                </button>
              </Show>
              <button onClick={() => void decide(p.id, "deny")}>{t("Refuser")}</button>
            </div>
          </div>
        )}
      </For>

      <footer class="claude-input">
        <Show when={mention()}>
          {(m) => (
            <div class="mention-list" role="listbox">
              <For each={m().options}>
                {(option, i) => (
                  <div
                    class="mention-option"
                    classList={{ active: i() === m().index }}
                    role="option"
                    title={option.detail}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      chooseMention(option);
                    }}
                  >
                    <span class="mention-name">
                      {mention()?.slash ? "/" : "@"}
                      {option.name}
                      {option.argument ? ":" : ""}
                    </span>
                    <span class="mention-detail">{option.detail}</span>
                  </div>
                )}
              </For>
            </div>
          )}
        </Show>
        <Show when={todos().length}>
          <div class="claude-todos">
            <button class="claude-todos-head" onClick={() => setTodosOpen((v) => !v)} title={t("Liste des tâches de Claude")}>
              <span>{todosOpen() ? "▾" : "▸"}</span>
              <span>{t("Tâches")}</span>
              <span class="claude-todos-count">
                {doneCount(todos())}/{todos().length}
              </span>
              <Show when={!todosOpen()}>
                <span class="claude-todos-current">{todos().find((x) => x.status === "in_progress")?.activeForm ?? ""}</span>
              </Show>
            </button>
            <Show when={doneCount(todos()) === todos().length && status() !== "busy"}>
              <button class="icon claude-todos-close" title={t("Masquer la liste terminée")} onClick={clearTodos}>
                ×
              </button>
            </Show>
            <Show when={todosOpen()}>
              <ul>
                <For each={todos()}>
                  {(todo) => (
                    <li class={`todo-${todo.status}`}>
                      <span class="todo-mark">{{ pending: "○", in_progress: "◐", completed: "✓" }[todo.status]}</span>
                      <span>{todo.status === "in_progress" ? todo.activeForm : todo.content}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>
        <Show when={images().length}>
          <div class="claude-attachments">
            <For each={images()}>
              {(image, i) => (
                <div class="attachment">
                  <img src={image.url} alt="Image collée" />
                  <button title={t("Retirer l'image")} onClick={() => setImages((list) => list.filter((_, j) => j !== i()))}>
                    ×
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>
        <textarea
          ref={textarea}
          placeholder={
            workspace() ? t("Demandez à Claude… @ pour joindre un fichier, la sélection, les problèmes ou le terminal") : t("Ouvrez un dossier pour commencer")
          }
          disabled={!workspace() || status() === "busy" || status() === "starting"}
          value={input()}
          onInput={(e) => {
            setInput(e.currentTarget.value);
            updateMention();
          }}
          onClick={updateMention}
          onBlur={() => setMention(null)}
          onPaste={(e) => void onPaste(e)}
          onKeyDown={(e) => {
            const m = mention();
            if (m) {
              const n = m.options.length;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setMention({ ...m, index: (m.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                chooseMention(m.options[m.index]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setMention(null);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div class="claude-options">
          <select
            value={model()}
            disabled={status() === "busy" || status() === "starting"}
            onChange={(e) => void chooseModel(e.currentTarget.value)}
            title={modelInfo()?.description ?? t("Modèle de la conversation")}
          >
            <For each={models().filter((m) => !m.overflow)}>{(m) => <option value={m.value} selected={m.value === model()}>{m.displayName}</option>}</For>
            <Show when={models().some((m) => m.overflow)}>
              <optgroup label={t("Autres modèles")}>
                <For each={models().filter((m) => m.overflow)}>{(m) => <option value={m.value} selected={m.value === model()}>{m.displayName}</option>}</For>
              </optgroup>
            </Show>
            <Show when={!models().some((m) => m.value === model())}>
              <option value={model()} selected>{model()}</option>
            </Show>
          </select>
          <Show when={effortLevels().length}>
            <select
              value={effort()}
              disabled={status() === "busy" || status() === "starting"}
              onChange={(e) => void chooseEffort(e.currentTarget.value)}
              title={t("Effort de réflexion : plus il est élevé, plus Claude réfléchit (et consomme). Changer redémarre Claude Code sur la même conversation.")}
            >
              <option value="" selected={!effort()}>{t("Effort par défaut")}</option>
              <For each={effortLevels()}>{(level) => <option value={level} selected={level === effort()}>{t("Effort : {level}", { level: t(EFFORT_LABELS[level] ?? level) })}</option>}</For>
            </select>
          </Show>
          <span class="claude-status">{t({ stopped: "Arrêté", starting: "Démarrage…", idle: "Prêt", busy: "Claude travaille…" }[status()])}</span>
        </div>
      </footer>
    </aside>
  );
}
