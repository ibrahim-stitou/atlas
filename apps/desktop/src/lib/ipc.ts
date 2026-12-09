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

export const fs = {
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  readFile: (path: string) => invoke<string>("read_file", { path }),
  writeFile: (path: string, content: string) => invoke<void>("write_file", { path, content }),
};

export const system = {
  memoryUsage: () => invoke<number | null>("memory_usage"),
};

export const claude = {
  sessions: (workspace: string) => invoke<SessionInfo[]>("claude_sessions", { workspace }),
  start: (options: ClaudeOptions) => invoke<void>("claude_start", { options }),
  send: (text: string) => invoke<void>("claude_send", { text }),
  stop: () => invoke<void>("claude_stop"),
  onEvent: (cb: (e: ClaudeEvent) => void): Promise<UnlistenFn> =>
    listen<ClaudeEvent>("claude://event", (e) => cb(e.payload)),
};
