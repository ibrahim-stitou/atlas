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
  effort?: string;
  /** Plugins Claude Code des extensions (`--plugin-dir`). */
  pluginDirs?: string[];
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

export interface ProjectStats {
  extensions: { extension: string; files: number; lines: number; bytes: number }[];
  largest: { rel: string; bytes: number }[];
  files: number;
  lines: number;
  bytes: number;
  binary: number;
  truncated: boolean;
}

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

export interface McpServerSpec {
  name: string;
  scope: "local" | "project" | "user";
  transport: "stdio" | "http" | "sse";
  target: string;
  args: string[];
}

/** `claude mcp add|remove`, exécutés dans le dossier du projet. */
export const claudeMcp = {
  add: (cwd: string, spec: McpServerSpec) => invoke<string>("claude_mcp_add", { cwd, spec }),
  remove: (cwd: string, name: string, scope: string) => invoke<string>("claude_mcp_remove", { cwd, name, scope }),
};

export const fs = {
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  readFile: (path: string) => invoke<string>("read_file", { path }),
  writeFile: (path: string, content: string) => invoke<void>("write_file", { path, content }),
  isReadonly: (path: string) => invoke<boolean>("is_readonly", { path }),
  setReadonly: (path: string, readonly: boolean) => invoke<void>("set_readonly", { path, readonly }),
  listFiles: (root: string) => invoke<FileItem[]>("list_files", { root }),
  projectStats: (root: string) => invoke<ProjectStats>("project_stats", { root }),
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
  move: (path: string, dir: string) => invoke<string>("move_path", { path, dir }),
  /** Vers la corbeille du système, jamais de suppression définitive. */
  trash: (path: string) => invoke<void>("trash_path", { path }),
  reveal: (path: string) => invoke<void>("reveal_path", { path }),
  /** Navigateur par défaut ; http et https seulement. */
  openExternal: (url: string) => invoke<void>("open_external", { url }),
  settingsPath: () => invoke<string>("settings_path"),
};

export interface MemoryUsage {
  /** Processus Atlas seul. */
  core: number;
  /** Atlas + descendants (WebView2, terminaux, Claude…). */
  total: number;
  processes: number;
}

export interface ListeningPort {
  port: number;
  address: string;
  pid: number;
  process: string;
}

export const spell = {
  /** Mots inconnus des dictionnaires (langues : "fr", "en"). */
  check: (words: string[], langs: string[]) => invoke<string[]>("spell_check", { words, langs }),
  suggest: (word: string, langs: string[]) => invoke<string[]>("spell_suggest", { word, langs }),
};

export const system = {
  memoryUsage: () => invoke<MemoryUsage | null>("memory_usage"),
  /** Ports TCP en écoute des processus lancés depuis Atlas. */
  listeningPorts: () => invoke<ListeningPort[]>("listening_ports"),
  /** Heure de lancement du processus (ms depuis l'époque Unix). */
  processStarted: () => invoke<number>("process_started"),
};

export interface Shell {
  program: string;
  args: string[];
}

export interface ShellProfile extends Shell {
  id: string;
  name: string;
}

export const term = {
  spawn: (cwd: string, cols: number, rows: number, shell?: Shell) => invoke<number>("term_spawn", { cwd, cols, rows, shell: shell ?? null }),
  profiles: () => invoke<ShellProfile[]>("term_profiles"),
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

/** État de connexion de Claude Code (`claude auth status`). */
export interface AuthStatus {
  installed: boolean;
  loggedIn: boolean;
  authMethod: string | null;
  apiProvider: string | null;
  apiKeySource: string | null;
  email: string | null;
  orgName: string | null;
  subscriptionType: string | null;
  loginExpiresAt: string | null;
  error: string | null;
}

export type AuthProvider = "subscription" | "apiKey" | "token" | "bedrock" | "vertex" | "foundry";
export type SecretKind = "apiKey" | "oauthToken" | "bedrockToken" | "foundryKey";

export interface AuthConfig {
  provider: AuthProvider;
  region: string;
  project: string;
  resource: string;
}

export interface TestReport {
  ok: boolean;
  durationMs: number;
  model: string | null;
  message: string;
}

export const claudeAuth = {
  status: () => invoke<AuthStatus>("claude_auth_status"),
  configure: (config: AuthConfig) => invoke<void>("claude_auth_configure", { config }),
  binary: () => invoke<string | null>("claude_binary"),
  logout: () => invoke<void>("claude_auth_logout"),
  test: () => invoke<TestReport>("claude_auth_test"),
  /** Range le secret dans le coffre du système : il ne revient jamais vers l'interface. */
  setSecret: (secret: SecretKind, value: string) => invoke<void>("claude_secret_set", { secret, value }),
  clearSecret: (secret: SecretKind) => invoke<void>("claude_secret_clear", { secret }),
  hasSecret: (secret: SecretKind) => invoke<boolean>("claude_secret_has", { secret }),
};

export const claude = {
  sessions: (workspace: string) => invoke<SessionInfo[]>("claude_sessions", { workspace }),
  start: (options: ClaudeOptions) => invoke<void>("claude_start", { options }),
  send: (text: string, images?: ImageAttachment[]) => invoke<void>("claude_send", { text, images }),
  /** Messages d'une session passée, pour les réafficher à la reprise. */
  transcript: (workspace: string, id: string) => invoke<TranscriptItem[]>("claude_transcript", { workspace, id }),
  transcriptPath: (workspace: string, id: string) => invoke<string | null>("claude_transcript_path", { workspace, id }),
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
  /** Opération interrompue par des conflits. */
  operation: "merge" | "rebase" | "cherry-pick" | "revert" | null;
}

export interface GitCommit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  /** Secondes depuis l'époque Unix. */
  time: number;
  refs: string[];
  subject: string;
}

export interface ChangedFile {
  status: string;
  path: string;
  from: string | null;
}

export interface CommitDetail {
  message: string;
  committer: string;
  commitTime: number;
  base: string | null;
  files: ChangedFile[];
}

export interface BlameCommit {
  hash: string;
  author: string;
  email: string;
  time: number;
  summary: string;
}
export interface Blame {
  commits: BlameCommit[];
  /** Indice dans `commits` de chaque ligne (à partir de 0). */
  lines: number[];
}

export interface ConflictSides {
  base: string | null;
  ours: string | null;
  theirs: string | null;
}

export interface Stash {
  index: number;
  message: string;
  time: number;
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
  churn: (root: string) => invoke<{ path: string; commits: number }[]>("git_churn", { root }),
  log: (root: string, query: { skip?: number; limit: number; path?: string | null; all?: boolean }) =>
    invoke<GitCommit[]>("git_log", { root, query }),
  commitDetail: (root: string, hash: string) => invoke<CommitDetail>("git_commit_detail", { root, hash }),
  diffFiles: (root: string, from: string, to: string) => invoke<ChangedFile[]>("git_diff_files", { root, from, to }),
  /** Fichier (relatif à la racine) à une révision ; "" : l'index ; ":2" / ":3" : côtés d'un conflit. */
  showText: (root: string, rev: string, path: string) => invoke<string | null>("git_show_text", { root, rev, path }),
  blame: (root: string, path: string, contents: string) => invoke<Blame>("git_blame", { root, path, contents }),
  stageContent: (root: string, path: string, content: string) => invoke<void>("git_stage_content", { root, path, content }),
  conflictSides: (root: string, path: string) => invoke<ConflictSides>("git_conflict_sides", { root, path }),
  resolveSide: (root: string, path: string, side: "ours" | "theirs") => invoke<void>("git_resolve_side", { root, path, side }),
  operation: (root: string, action: "continue" | "abort") => invoke<string>("git_operation", { root, action }),
  stashes: (root: string) => invoke<Stash[]>("git_stashes", { root }),
  stashPush: (root: string, message: string, untracked: boolean) => invoke<string>("git_stash_push", { root, message, untracked }),
  stashAction: (root: string, action: "apply" | "pop" | "drop", index: number) => invoke<string>("git_stash_action", { root, action, index }),
  tags: (root: string) => invoke<string[]>("git_tags", { root }),
  tagCreate: (root: string, name: string, message = "", rev = "") => invoke<string>("git_tag_create", { root, name, message, rev }),
  tagDelete: (root: string, name: string) => invoke<string>("git_tag_delete", { root, name }),
  pushTags: (root: string) => invoke<string>("git_push_tags", { root }),
  /** Clone `url` dans un nouveau dossier de `parent` ; renvoie son chemin. */
  clone: (url: string, parent: string) => invoke<string>("git_clone", { url, parent }),
  remoteBranches: (root: string) => invoke<string[]>("git_remote_branches", { root }),
  branchDelete: (root: string, name: string, force = false) => invoke<string>("git_branch_delete", { root, name, force }),
  branchAt: (root: string, name: string, rev: string) => invoke<string>("git_branch_at", { root, name, rev }),
  integrate: (root: string, action: "merge" | "rebase" | "cherry-pick" | "revert", rev: string) =>
    invoke<string>("git_integrate", { root, action, rev }),
};

/** Pull requests GitHub (outil `gh`) : réponses JSON brutes. */
export const github = {
  prList: (root: string, state = "open") => invoke<string>("gh_pr_list", { root, state }).then((j) => JSON.parse(j)),
  prView: (root: string, number: number) => invoke<string>("gh_pr_view", { root, number }).then((j) => JSON.parse(j)),
  prFetch: (root: string, number: number, base: string) => invoke<{ head: string; base: string }>("gh_pr_fetch", { root, number, base }),
  prComment: (root: string, number: number, body: string) => invoke<string>("gh_pr_comment", { root, number, body }),
  prReview: (root: string, number: number, event: "approve" | "request-changes" | "comment", body: string) =>
    invoke<string>("gh_pr_review", { root, number, event, body }),
  prCheckout: (root: string, number: number) => invoke<string>("gh_pr_checkout", { root, number }),
};
