// Appels typés vers le cœur Rust (src-tauri/src/lib.rs).
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface SessionInfo {
  id: string;
  title: string | null;
  lastPrompt: string | null;
  updatedAt: number;
}

export type PermissionMode = "default" | "acceptEdits" | "plan";

export interface ClaudeOptions {
  cwd: string;
  resume?: string;
  permissionMode: PermissionMode;
  model?: string;
}

export type ClaudeEvent =
  | { kind: "message"; data: StreamMessage }
  | { kind: "stderr"; line: string }
  | { kind: "exited"; code: number | null };

/** Événement `stream-json` de Claude Code. On ne type que ce que l'UI lit. */
export interface StreamMessage {
  type: string;
  subtype?: string;
  session_id?: string;
  // stream_event
  event?: {
    type: string;
    delta?: { type: string; text?: string };
    content_block?: { type: string };
  };
  // assistant / user
  message?: { id?: string; content?: ContentBlock[] | string };
  parent_tool_use_id?: string | null;
  // result
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
  num_turns?: number;
}

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; is_error?: boolean; content?: unknown }
  | { type: string; [key: string]: unknown };

export interface FileItem {
  path: string;
  /** Chemin relatif au workspace, séparateur `/`. */
  rel: string;
}

export interface SearchOptions {
  query: string;
  caseSensitive: boolean;
  regex: boolean;
  wholeWord: boolean;
  maxResults?: number;
}

export interface SearchMatch {
  path: string;
  rel: string;
  /** À partir de 1. */
  line: number;
  /** En caractères, à partir de 0. */
  column: number;
  text: string;
}

export interface SearchResult {
  matches: SearchMatch[];
  truncated: boolean;
}

export interface HistoryEntry {
  id: string;
  time: number;
  size: number;
}

/** Historique local des fichiers (copies faites à l'enregistrement). */
export const localHistory = {
  save: (path: string, text: string, max: number) => invoke<boolean>("history_save", { path, text, max }),
  list: (path: string) => invoke<HistoryEntry[]>("history_list", { path }),
  read: (path: string, id: string) => invoke<string>("history_read", { path, id }),
};

export const fs = {
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  readFile: (path: string) => invoke<string>("read_file", { path }),
  writeFile: (path: string, content: string) => invoke<void>("write_file", { path, content }),
  listFiles: (root: string) => invoke<FileItem[]>("list_files", { root }),
  search: (root: string, options: SearchOptions) => invoke<SearchResult>("search_text", { root, options }),
  replaceInFiles: (paths: string[], options: SearchOptions, replacement: string) =>
    invoke<{ files: string[]; replacements: number; failed: [string, string][] }>("replace_in_files", { paths, options, replacement }),
  /** Surveille le workspace ; les chemins changés arrivent via `onChanged`. */
  watch: (root: string) => invoke<void>("watch_workspace", { root }),
  onChanged: (cb: (paths: string[]) => void): Promise<UnlistenFn> =>
    listen<string[]>("fs://changed", (e) => cb(e.payload)),
  createFile: (dir: string, name: string) => invoke<string>("create_file", { dir, name }),
  createDir: (dir: string, name: string) => invoke<string>("create_dir", { dir, name }),
  rename: (path: string, name: string) => invoke<string>("rename_path", { path, name }),
  /** Vers la corbeille du système, jamais de suppression définitive. */
  trash: (path: string) => invoke<void>("trash_path", { path }),
  reveal: (path: string) => invoke<void>("reveal_path", { path }),
  settingsPath: () => invoke<string>("settings_path"),
};

export interface MemoryUsage {
  /** Processus Lumen seul. */
  core: number;
  /** Lumen + descendants (WebView2, terminaux, Claude…). */
  total: number;
  processes: number;
}

export const system = {
  memoryUsage: () => invoke<MemoryUsage | null>("memory_usage"),
};

export const term = {
  spawn: (cwd: string, cols: number, rows: number) => invoke<number>("term_spawn", { cwd, cols, rows }),
  write: (id: number, data: string) => invoke<void>("term_write", { id, data }),
  resize: (id: number, cols: number, rows: number) => invoke<void>("term_resize", { id, cols, rows }),
  kill: (id: number) => invoke<void>("term_kill", { id }),
  onOutput: (cb: (e: { id: number; data: string }) => void) =>
    listen<{ id: number; data: string }>("term://output", (e) => cb(e.payload)),
  onExit: (cb: (e: { id: number; code: number | null }) => void) =>
    listen<{ id: number; code: number | null }>("term://exit", (e) => cb(e.payload)),
};

export type AssistKind = "complete" | "edit" | "write";

export interface AssistOptions {
  cwd: string;
  kind: AssistKind;
  model?: string;
}

/** Processus Claude Code d'assistance (complétion, Ctrl+K…), un par canal. */
export const assist = {
  start: (channel: string, options: AssistOptions) => invoke<void>("assist_start", { channel, options }),
  send: (channel: string, text: string) => invoke<void>("assist_send", { channel, text }),
  interrupt: (channel: string, requestId: string) => invoke<void>("assist_interrupt", { channel, requestId }),
  stop: (channel: string) => invoke<void>("assist_stop", { channel }),
  /** Arrête les processus laissés par un chargement précédent de l'interface. */
  reset: () => invoke<void>("assist_reset"),
  onEvent: (cb: (e: { channel: string; event: ClaudeEvent }) => void): Promise<UnlistenFn> =>
    listen<{ channel: string; event: ClaudeEvent }>("assist://event", (e) => cb(e.payload)),
};

/** Image jointe à un message (base64 sans préfixe `data:`). */
export interface ImageAttachment {
  mediaType: string;
  data: string;
}

export type TranscriptItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; name: string; detail: string };

export const claude = {
  sessions: (workspace: string) => invoke<SessionInfo[]>("claude_sessions", { workspace }),
  start: (options: ClaudeOptions) => invoke<void>("claude_start", { options }),
  send: (text: string, images?: ImageAttachment[]) => invoke<void>("claude_send", { text, images }),
  /** Messages d'une session passée, pour les réafficher à la reprise. */
  transcript: (workspace: string, id: string) => invoke<TranscriptItem[]>("claude_transcript", { workspace, id }),
  stop: () => invoke<void>("claude_stop"),
  /** Message du protocole de contrôle (réponse d'autorisation, serveur MCP, interruption). */
  control: (message: unknown) => invoke<void>("claude_control", { message }),
  onEvent: (cb: (e: ClaudeEvent) => void): Promise<UnlistenFn> =>
    listen<ClaudeEvent>("claude://event", (e) => cb(e.payload)),
};

export interface GitFile {
  path: string;
  from: string | null;
  index: string;
  worktree: string;
  conflict: boolean;
}

export interface RepoStatus {
  root: string;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
}

export interface PendingChanges {
  staged: boolean;
  stat: string;
  diff: string;
  untracked: string[];
  recent: string[];
}

export const git = {
  status: (path: string) => invoke<RepoStatus | null>("git_status", { path }),
  headText: (path: string) => invoke<string | null>("git_head_text", { path }),
  stage: (root: string, paths: string[]) => invoke<void>("git_stage", { root, paths }),
  unstage: (root: string, paths: string[]) => invoke<void>("git_unstage", { root, paths }),
  discard: (root: string, paths: string[]) => invoke<void>("git_discard", { root, paths }),
  commit: (root: string, message: string, amend = false) => invoke<string>("git_commit", { root, message, amend }),
  /** Changements qui seront validés (index, sinon arbre de travail) et derniers sujets de commit. */
  pending: (root: string) => invoke<PendingChanges>("git_pending", { root }),
  sync: (root: string, action: "push" | "pull" | "fetch") => invoke<string>("git_sync", { root, action }),
  branches: (root: string) => invoke<string[]>("git_branches", { root }),
  switchBranch: (root: string, branch: string, create = false) => invoke<void>("git_switch", { root, branch, create }),
};
