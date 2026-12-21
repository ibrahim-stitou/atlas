// Client LSP : un serveur de langage par langage et par workspace, branché sur CodeMirror
// (complétion, diagnostics, survol, aller à la définition, formatage).
import { endJobs, lspProgress, withJob } from "./progress";
import { type Completion, type CompletionContext, type CompletionResult, snippet } from "@codemirror/autocomplete";
import { notify, notifyError, notifyInfo, notifyWarning } from "./notify";
import { appendOutput, setOutputChannel } from "./output";
import { t } from "./i18n";
import { lastUsefulLines } from "./serverOutput";
import { lspSnippetToCodeMirror } from "./completionLogic";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import { highlightingFor } from "@codemirror/language";
import { EditorState, Prec, StateEffect, StateField, type Text } from "@codemirror/state";
import { type Tag, tags } from "@lezer/highlight";
import { decodeSemanticTokens } from "./semanticLogic";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  hoverTooltip,
  keymap,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import { openMenu } from "../components/ContextMenu";
import { settings } from "./settings";
import { activeTheme } from "./theme";
import { askClaude, promptText, setPalette, showPanel, showSidebar } from "./ui";
import { diagnosticPrompt } from "./claudeLogic";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { extensionOf, languageByName } from "./languages";
import { onExtensionSettingChange } from "./extensionSettings";
import { configurationSection } from "./extensionsLogic";
import { norm, relativeTo } from "./paths";
import { classFileName, fromUri, toUri } from "./uri";
import { fs } from "./ipc";
import { springCompletion, springHooks } from "./springConfig";
import { chainAt, type Crumb, SYMBOL_KINDS } from "./symbols";
import { activePath, docPath, eachView, editorHooks, isPrimaryView, openFile, setError, withView, workspace } from "./workspace";

/** Serveurs restés d'une page précédente (WebView rechargée) : arrêtés avant d'en lancer d'autres. */
const previousServersStopped = invoke("lsp_stop_all").catch(() => {});

interface ServerSpec {
  name: string;
  commands: string[];
  args: string[];
  /** Extension de fichier → identifiant de langage LSP. */
  languages: Record<string, string>;
  install: string;
  /** Installation à faire soi-même (pas de commande sûre et universelle). */
  manual?: boolean;
  /** Options d'initialisation propres au serveur. */
  initializationOptions?: (root: string) => Promise<unknown>;
  /** Réglages envoyés par `workspace/didChangeConfiguration` après l'initialisation. */
  settings?: unknown;
  /** Extension qui déclare le serveur ; ses paramètres sont lus par `configuration`. */
  extension?: string;
  /** Réglages imbriqués servis à `workspace/configuration` et renvoyés quand ils changent. */
  configuration?: () => Record<string, unknown>;
  /** Commande calculée pour le projet (au lieu de chercher `commands`) ; `null` : serveur absent. */
  launch?: (root: string) => Promise<{ command: string; args: string[] } | null>;
}

/** Réglages d'Eclipse JDT LS : import Maven et Gradle, complétion et imports pour Spring et JUnit. */
const JAVA_SETTINGS = {
  java: {
    import: {
      // Métadonnées Eclipse (.project, .classpath, .settings) hors du projet : rien à ignorer dans git.
      generatesMetadataFilesAtProjectRoot: false,
      maven: { enabled: true },
      gradle: { enabled: true, wrapper: { enabled: true } },
      exclusions: ["**/node_modules/**", "**/.metadata/**", "**/archetype-resources/**", "**/META-INF/maven/**"],
    },
    configuration: { updateBuildConfiguration: "automatic" },
    autobuild: { enabled: true },
    maven: { downloadSources: true },
    signatureHelp: { enabled: true },
    contentProvider: { preferred: "fernflower" },
    inlayHints: { parameterNames: { enabled: "literals" } },
    format: { enabled: true },
    completion: {
      importOrder: ["java", "javax", "jakarta", "org", "com", ""],
      // Méthodes statiques proposées sans import préalable (assertions et mocks dans les tests).
      favoriteStaticMembers: [
        "org.junit.jupiter.api.Assertions.*",
        "org.junit.Assert.*",
        "org.assertj.core.api.Assertions.*",
        "org.mockito.Mockito.*",
        "org.mockito.ArgumentMatchers.*",
        "org.hamcrest.Matchers.*",
        "org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*",
        "org.springframework.test.web.servlet.result.MockMvcResultMatchers.*",
      ],
      filteredTypes: ["java.awt.*", "com.sun.*", "sun.*", "jdk.*", "org.graalvm.*", "io.micrometer.shaded.*"],
    },
    sources: { organizeImports: { starThreshold: 99, staticStarThreshold: 99 } },
    codeGeneration: { generateComments: false, useBlocks: true },
  },
};

const SERVERS: ServerSpec[] = [
  {
    name: "TypeScript",
    commands: ["typescript-language-server"],
    args: ["--stdio"],
    languages: { ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescriptreact", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascriptreact" },
    install: "npm i -g typescript-language-server typescript",
    // TypeScript 7 (compilateur natif) n'a plus de tsserver.js : son `tsc` sert lui-même de serveur.
    launch: async (root) => {
      const native = await invoke<string | null>("lsp_typescript_native", { root });
      if (native) return { command: native, args: ["--lsp", "--stdio"] };
      const command = await invoke<string | null>("lsp_find", { names: ["typescript-language-server"] });
      return command ? { command, args: ["--stdio"] } : null;
    },
    // Sans TypeScript dans le projet, le serveur refuse de démarrer : on lui donne celui installé globalement.
    initializationOptions: async (root) => {
      const path = await invoke<string | null>("lsp_tsserver", { root });
      // Imports automatiques des modules et snippets proposés par tsserver.
      const preferences = { includeCompletionsWithSnippetText: true, includeCompletionsForModuleExports: true };
      return path ? { tsserver: { path }, preferences } : { preferences };
    },
    // Fonctions complétées avec leurs parenthèses et paramètres : « max($1) ».
    settings: (() => {
      // Noms de paramètres pour les littéraux, types des retours et des paramètres implicites.
      const inlayHints = {
        includeInlayParameterNameHints: "literals",
        includeInlayFunctionLikeReturnTypeHints: true,
        includeInlayFunctionParameterTypeHints: true,
        includeInlayEnumMemberValueHints: true,
      };
      return { completions: { completeFunctionCalls: true }, typescript: { inlayHints }, javascript: { inlayHints } };
    })(),
  },
  { name: "rust-analyzer", commands: ["rust-analyzer"], args: [], languages: { rs: "rust" }, install: "rustup component add rust-analyzer" },
  { name: "Pyright", commands: ["pyright-langserver", "basedpyright-langserver"], args: ["--stdio"], languages: { py: "python", pyi: "python" }, install: "npm i -g pyright" },
  { name: "gopls", commands: ["gopls"], args: [], languages: { go: "go" }, install: "go install golang.org/x/tools/gopls@latest" },
  {
    name: "clangd",
    commands: ["clangd"],
    args: [],
    languages: { c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp" },
    install: "winget install LLVM.LLVM (ou le paquet clangd de votre système)",
    manual: true,
  },
  {
    name: "Eclipse JDT LS",
    commands: [],
    args: [],
    languages: { java: "java" },
    install: "téléchargement d'Eclipse JDT LS dans le dossier de données d'Atlas (Java 21 ou plus récent requis pour le faire tourner)",
    launch: (root) => invoke("lsp_jdtls_launch", { root, maxHeap: settings["java.jdtls.maxHeap"] }),
    initializationOptions: async () => ({
      // Greffon java-debug : sessions de débogage, classes principales et classpath.
      bundles: await invoke<string | null>("java_debug_bundle").then((jar) => (jar ? [jar] : [])),
      settings: JAVA_SETTINGS,
      extendedClientCapabilities: { classFileContentsSupport: true, generateToStringPromptSupport: false, advancedOrganizeImportsSupport: false },
    }),
    settings: JAVA_SETTINGS,
  },
  { name: "Intelephense", commands: ["intelephense"], args: ["--stdio"], languages: { php: "php" }, install: "npm i -g intelephense" },
  { name: "CSS", commands: ["vscode-css-language-server"], args: ["--stdio"], languages: { css: "css", scss: "scss", less: "less" }, install: "npm i -g vscode-langservers-extracted" },
  { name: "HTML", commands: ["vscode-html-language-server"], args: ["--stdio"], languages: { html: "html", htm: "html" }, install: "npm i -g vscode-langservers-extracted" },
  { name: "JSON", commands: ["vscode-json-language-server"], args: ["--stdio"], languages: { json: "json", jsonc: "jsonc" }, install: "npm i -g vscode-langservers-extracted" },
  {
    name: "YAML",
    commands: ["yaml-language-server"],
    args: ["--stdio"],
    languages: { yml: "yaml", yaml: "yaml" },
    install: "npm i -g yaml-language-server",
    // Schémas du catalogue SchemaStore : docker-compose, GitHub Actions, Kubernetes, OpenAPI…
    settings: { yaml: { validate: true, hover: true, completion: true, format: { enable: true }, schemaStore: { enable: true } } },
  },
  {
    name: "Bash",
    commands: ["bash-language-server"],
    args: ["start"],
    languages: { sh: "shellscript", bash: "shellscript", zsh: "shellscript", ksh: "shellscript", "@shell": "shellscript" },
    install: "npm i -g bash-language-server",
  },
  { name: "Dockerfile", commands: ["docker-langserver"], args: ["--stdio"], languages: { dockerfile: "dockerfile", containerfile: "dockerfile", "@dockerfile": "dockerfile" }, install: "npm i -g dockerfile-language-server-nodejs" },
  {
    // sqls : complétion des mots-clés et mise en forme ; avec une connexion déclarée
    // (~/.config/sqls/config.yml), complétion des tables et colonnes de la base.
    name: "SQL",
    commands: [],
    args: [],
    languages: { sql: "sql", ddl: "sql", dml: "sql", pgsql: "sql", psql: "sql", mysql: "sql" },
    install: "téléchargement de sqls (github.com/sqls-server) dans le dossier de données d'Atlas",
    launch: async () => {
      const command = await invoke<string | null>("lsp_sqls_path");
      return command ? { command, args: [] } : null;
    },
  },
  // Le paquet npm de taplo n'inclut pas le serveur : version complète compilée avec Cargo.
  { name: "TOML", commands: ["taplo"], args: ["lsp", "stdio"], languages: { toml: "toml", "@toml": "toml" }, install: "cargo install taplo-cli --locked --features lsp" },
  { name: "Svelte", commands: ["svelteserver"], args: ["--stdio"], languages: { svelte: "svelte" }, install: "npm i -g svelte-language-server" },
  { name: "C#", commands: ["csharp-ls"], args: [], languages: { cs: "csharp", csx: "csharp" }, install: "dotnet tool install --global csharp-ls (SDK .NET 10 ou plus récent)" },
  { name: "Ruby LSP", commands: ["ruby-lsp"], args: [], languages: { rb: "ruby", rake: "ruby", gemspec: "ruby", ru: "ruby", "@ruby": "ruby" }, install: "gem install ruby-lsp" },
  {
    name: "Dart",
    commands: ["dart"],
    args: ["language-server", "--protocol=lsp"],
    languages: { dart: "dart" },
    install: "SDK Dart ou Flutter (https://dart.dev/get-dart) : la commande « dart » contient le serveur",
    manual: true,
  },
  {
    name: "Lua",
    commands: ["lua-language-server"],
    args: [],
    languages: { lua: "lua" },
    install: "winget install LuaLS.lua-language-server (ou le paquet lua-language-server de votre système)",
    manual: true,
  },
];

/** Clé de langage d'un fichier pour les serveurs : son nom (`Dockerfile`, `Gemfile`), sinon son extension. */
export function lspKey(path: string): string {
  return languageByName(path) ?? extensionOf(path);
}

/** Serveurs de settings.json (prioritaires), puis le catalogue. */
function allSpecs(): ServerSpec[] {
  const user = Object.entries(settings["lsp.servers"]).map(([name, s]) => ({
    name,
    commands: [s.command],
    args: s.args,
    languages: Object.fromEntries(s.extensions.map((ext) => [ext, s.languageId ?? ext])),
    install: `commande « ${s.command} » déclarée dans settings.json (lsp.servers)`,
    manual: true,
  }));
  return [...user, ...extensionServers, ...SERVERS];
}

/** Serveurs déclarés par les extensions : après ceux de settings.json, avant le catalogue. */
let extensionServers: ServerSpec[] = [];
export function setExtensionServers(servers: Array<Pick<ServerSpec, "name" | "commands" | "args" | "languages" | "install" | "extension" | "configuration">>) {
  extensionServers = servers.map((s) => ({ ...s, manual: true }));
}
// Un paramètre d'extension changé est renvoyé tout de suite à ses serveurs en marche.
onExtensionSettingChange((extension) => {
  for (const spec of extensionServers)
    if (spec.extension === extension && spec.configuration)
      void clients.get(spec.name)?.then((c) => c?.notify("workspace/didChangeConfiguration", { settings: spec.configuration!() }));
});

/** Sources de bibliothèques du cache : lues sans serveur (elles ne sont pas dans le projet). */
const isLibrarySource = (path: string) => /[\\/]jdt-sources[\\/]/.test(path);

const specFor = (path: string) =>
  settings["lsp.enabled"] && !isLibrarySource(path) ? allSpecs().find((s) => lspKey(path) in s.languages) : undefined;

// ── Positions ───────────────────────────────────────────────────────────────

export interface Position {
  line: number;
  character: number;
}
export interface Range {
  start: Position;
  end: Position;
}

export const toPosition = (doc: Text, offset: number): Position => {
  const line = doc.lineAt(offset);
  return { line: line.number - 1, character: offset - line.from };
};

export const toOffset = (doc: Text, pos: Position) => {
  if (pos.line >= doc.lines) return doc.length;
  const line = doc.line(pos.line + 1);
  return Math.min(line.from + pos.character, line.to);
};

// ── Fonctions de langage des extensions avec code ───────────────────────────

export type ProviderFeature = "completion" | "hover" | "codeActions" | "formatting";

export interface ProviderCompletion {
  label: string;
  kind: string;
  detail?: string | null;
  insertText?: string | null;
}

export interface ProviderCodeAction {
  title: string;
  edits: { range: Range; newText: string }[];
  command?: string | null;
  /** Extension qui propose l'action (nom affiché, et exécution de sa commande). */
  extension: string;
  extensionName: string;
}

/** Fonctions de langage des extensions (`language-provider`), branchées par `extensionHost`. */
export interface LanguageProviders {
  provides(feature: ProviderFeature, path: string): boolean;
  complete(path: string, text: string, at: Position): Promise<ProviderCompletion[]>;
  hover(path: string, text: string, at: Position): Promise<string[]>;
  codeActions(path: string, text: string, range: Range): Promise<ProviderCodeAction[]>;
  /** Modifications de la première extension qui formate ce fichier, null s'il n'y en a pas. */
  format(path: string, text: string): Promise<{ range: Range; newText: string }[] | null>;
  runCommand(extension: string, command: string): void;
}

export const languageProviders: { current: LanguageProviders | null } = { current: null };

const providerFor = (feature: ProviderFeature, path: string | null | undefined) => {
  const p = languageProviders.current;
  return p && path && p.provides(feature, path) ? p : null;
};

// ── Connexions ──────────────────────────────────────────────────────────────

type Status = "starting" | "ready" | "missing" | "installing" | "stopped" | "failed";

/** État par serveur (nom), pour la barre d'état. */
export const [lspStatus, setLspStatus] = createStore<Record<string, Status>>({});
/** Dernière erreur de démarrage de chaque serveur. */
const [lspErrors, setLspErrors] = createStore<Record<string, string | undefined>>({});

export class Client {
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: unknown) => void }>();
  capabilities: any = {};
  readonly opened = new Map<string, number>(); // uri → version
  ready: Promise<void>;
  /** Options d'initialisation envoyées (greffons de JDT LS chargés, par exemple). */
  initializationOptions: any;

  constructor(
    readonly id: number,
    readonly spec: ServerSpec,
    root: string,
  ) {
    this.ready = this.initialize(root, spec);
  }

  private async initialize(root: string, spec: ServerSpec) {
    const initializationOptions = (this.initializationOptions = await spec.initializationOptions?.(root).catch(() => undefined));
    const result = await this.request("initialize", {
      processId: null,
      clientInfo: { name: "Atlas" },
      initializationOptions,
      rootUri: toUri(root),
      workspaceFolders: [{ uri: toUri(root), name: root.split(/[\\/]/).pop() }],
      capabilities: {
        general: { positionEncodings: ["utf-16"] },
        textDocument: {
          synchronization: { didSave: true },
          completion: {
            completionItem: {
              snippetSupport: true,
              documentationFormat: ["markdown", "plaintext"],
              insertReplaceSupport: true,
              labelDetailsSupport: true,
              resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] },
            },
            contextSupport: true,
          },
          hover: { contentFormat: ["markdown", "plaintext"] },
          definition: { linkSupport: true },
          typeDefinition: { linkSupport: true },
          implementation: { linkSupport: true },
          callHierarchy: {},
          typeHierarchy: {},
          formatting: {},
          publishDiagnostics: { relatedInformation: false },
          references: {},
          inlayHint: {},
          semanticTokens: {
            requests: { full: true },
            tokenTypes: TOKEN_TYPES,
            tokenModifiers: TOKEN_MODIFIERS,
            formats: ["relative"],
          },
          rename: { prepareSupport: false },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          signatureHelp: {
            signatureInformation: { documentationFormat: ["markdown", "plaintext"], parameterInformation: { labelOffsetSupport: true } },
          },
          codeAction: {
            codeActionLiteralSupport: {
              codeActionKind: {
                valueSet: ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports", "source.fixAll"],
              },
            },
            resolveSupport: { properties: ["edit"] },
            dataSupport: true,
            isPreferredSupport: true,
          },
        },
        workspace: {
          configuration: true,
          workspaceFolders: true,
          applyEdit: true,
          workspaceEdit: { documentChanges: true },
          symbol: { resolveSupport: { properties: ["location.range"] } },
        },
        window: { workDoneProgress: true },
      },
    });
    this.capabilities = result?.capabilities ?? {};
    this.notify("initialized", {});
    const settings = spec.settings ?? spec.configuration?.();
    if (settings && Object.keys(settings).length) this.notify("workspace/didChangeConfiguration", { settings });
  }

  request(method: string, params: unknown): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params }).catch((e) => {
        this.pending.delete(id);
        reject(e);
      });
    });
  }

  notify(method: string, params: unknown) {
    void this.send({ jsonrpc: "2.0", method, params }).catch(() => {});
  }

  private send(message: object) {
    return invoke<void>("lsp_send", { id: this.id, message: JSON.stringify(message) });
  }

  receive(msg: any) {
    if (msg.method === undefined) {
      const waiter = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) waiter?.reject(new Error(msg.error.message));
      else waiter?.resolve(msg.result);
      return;
    }
    if (msg.method === "workspace/applyEdit") {
      void applyWorkspaceEdit(msg.params?.edit).then((applied) =>
        this.send({ jsonrpc: "2.0", id: msg.id, result: { applied } }).catch(() => {}),
      );
      return;
    }
    if (msg.id !== undefined) {
      // Requête du serveur : réponses minimales et neutres.
      // Réglages des extensions, sinon ceux du catalogue (le serveur YAML les lit ainsi).
      const config = this.spec.configuration?.() ?? (this.spec.settings as Record<string, unknown> | undefined);
      const result =
        msg.method === "workspace/configuration" ? (msg.params?.items ?? []).map((item: any) => (config ? configurationSection(config, item?.section) : null)) : null;
      void this.send({ jsonrpc: "2.0", id: msg.id, result }).catch(() => {});
      return;
    }
    if (msg.method === "textDocument/publishDiagnostics") receiveDiagnostics(msg.params.uri, msg.params.diagnostics ?? []);
    else if (msg.method === "$/progress" && msg.params?.token !== undefined) lspProgress(this.spec.name, msg.params.token, msg.params.value);
    else if ((msg.method === "window/logMessage" || msg.method === "window/showMessage") && msg.params?.message)
      appendOutput(this.spec.name, msg.params.message);
  }

  /** Fin de la sortie d'erreur du processus, quand il s'est terminé. */
  stderr = "";

  /** Processus terminé : les requêtes en attente (initialize compris) échouent au lieu de rester pendantes. */
  exited(stderr: string): void {
    this.stderr = stderr;
    for (const w of this.pending.values()) w.reject(new Error("serveur arrêté"));
    this.pending.clear();
  }

  /** Arrête le serveur ; la promesse est tenue quand son processus est terminé. */
  stop(): Promise<void> {
    endJobs(`lsp:${this.spec.name}:`);
    for (const w of this.pending.values()) w.reject(new Error("serveur arrêté"));
    this.pending.clear();
    const shutdown = this.request("shutdown", null);
    // Un serveur qui ne répond plus est arrêté quand même.
    return Promise.race([shutdown, new Promise((r) => setTimeout(r, 5000))])
      .catch(() => {})
      .then(() => {
        this.notify("exit", null);
        return new Promise<void>((r) => setTimeout(r, 500));
      })
      .then(() => invoke("lsp_stop", { id: this.id }))
      .then(
        () => {},
        () => {},
      );
  }
}

const clients = new Map<string, Promise<Client | null>>();
const byId = new Map<number, Client>();

void listen<{ id: number; message: string }>("lsp://message", (e) => {
  try {
    byId.get(e.payload.id)?.receive(JSON.parse(e.payload.message));
  } catch {
    /* message illisible : ignoré */
  }
});
void listen<{ id: number; stderr: string }>("lsp://exit", (e) => {
  const client = byId.get(e.payload.id);
  if (!client) return;
  byId.delete(e.payload.id);
  clients.delete(client.spec.name);
  setLspStatus(client.spec.name, "stopped");
  if (e.payload.stderr) appendOutput(client.spec.name, e.payload.stderr);
  client.exited(e.payload.stderr);
});

/** Serveurs démarrés et prêts (recherche de symboles dans tout le projet). */
export async function readyClients(): Promise<Client[]> {
  const list = await Promise.all([...clients.values()]);
  return list.filter((c): c is Client => !!c);
}

function clientFor(spec: ServerSpec): Promise<Client | null> {
  const root = workspace();
  if (!root) return Promise.resolve(null);
  let client = clients.get(spec.name);
  if (!client) {
    setLspStatus(spec.name, "starting");
    let started: Client | undefined;
    client = (async () => {
      const launch = spec.launch
        ? await spec.launch(root)
        : await invoke<string | null>("lsp_find", { names: spec.commands }).then((command) => (command ? { command, args: spec.args } : null));
      if (!launch) {
        // Pas mis en cache : installé entre-temps, le serveur démarre à la prochaine ouverture.
        clients.delete(spec.name);
        setLspStatus(spec.name, "missing");
        return null;
      }
      await previousServersStopped;
      const { command, args } = launch;
      const id = await invoke<number>("lsp_start", { command, args, root });
      const c = (started = new Client(id, spec, root));
      byId.set(id, c);
      await c.ready;
      setLspErrors(spec.name, undefined);
      setLspStatus(spec.name, "ready");
      appendOutput(spec.name, `${command} ${args.join(" ")} démarré dans ${root}`);
      return c;
    })().catch((e) => {
      // Un serveur qui refuse initialize reste parfois en vie : on l'arrête, et on réessaiera plus tard.
      if (started) {
        byId.delete(started.id);
        void invoke("lsp_stop", { id: started.id });
      }
      clients.delete(spec.name);
      // Arrêté avant d'être prêt : mauvais programme sous ce nom (le taplo de npm, sans serveur
      // de langage, par exemple) ou installation incomplète.
      const died = started && !byId.has(started.id) && String(e).includes("serveur arrêté");
      const lastLines = died ? lastUsefulLines(started!.stderr) : "";
      const message = died
        ? lastLines
          ? t("{name} s'est arrêté pendant son démarrage. Dernières lignes du serveur :\n{lines}", { name: spec.name, lines: lastLines })
          : t("{name} s'est arrêté pendant son démarrage : la commande trouvée n'est peut-être pas le serveur de langage. Installation conseillée : {how}", { name: spec.name, how: spec.install })
        : e instanceof Error
            ? e.message
            : String(e);
      setLspErrors(spec.name, message);
      setLspStatus(spec.name, "failed");
      appendOutput(spec.name, `échec du démarrage : ${message}`);
      return null;
    });
    clients.set(spec.name, client);
  }
  return client;
}

// Complétion de la configuration Spring : classpath d'exécution du module, selon JDT LS.
springHooks.classpath = async (uri) => {
  const client = await clientFor(SERVERS.find((s) => s.name === JDTLS)!);
  await client?.ready;
  if (!client) return null;
  const r = await client.request("workspace/executeCommand", { command: "java.project.getClasspaths", arguments: [uri, JSON.stringify({ scope: "runtime" })] });
  return Array.isArray(r?.classpaths) ? r.classpaths : null;
};

/** Nom du serveur Java dans le catalogue. */
export const JDTLS = "Eclipse JDT LS";

/**
 * Client JDT LS du projet, avec le greffon de débogage : installé au besoin, puis le serveur
 * redémarre pour le charger. null si le serveur Java n'est pas installé ou ne démarre pas.
 */
export async function javaDebugClient(): Promise<Client | null> {
  const spec = SERVERS.find((s) => s.name === JDTLS)!;
  let jar = await invoke<string | null>("java_debug_bundle");
  if (!jar) jar = await invoke<string>("java_debug_install");
  let client = await clientFor(spec);
  if (client && !client.initializationOptions?.bundles?.includes(jar)) {
    clients.delete(spec.name);
    byId.delete(client.id);
    setLspStatus(spec.name, "starting");
    // Même dossier de travail : l'ancien serveur doit avoir quitté avant le nouveau.
    await client.stop();
    client = await clientFor(spec);
    // Espace de travail encore verrouillé par la JVM précédente : nouvel essai un peu plus tard.
    if (!client) client = await new Promise((r) => setTimeout(r, 3000)).then(() => clientFor(spec));
  }
  await client?.ready;
  return client;
}

function stopAll() {
  for (const c of byId.values()) c.stop();
  byId.clear();
  clients.clear();
  setLspStatus(reconcile({}));
  setLspErrors(reconcile({}));
  for (const k of Object.keys(lspRaw)) delete lspRaw[k];
  setDiagnosticsStore(reconcile(mergedExtra()));
  recount();
}

createRoot(() => createEffect(on(workspace, stopAll, { defer: true })));
window.addEventListener("beforeunload", stopAll);

// ── Synchronisation des documents ───────────────────────────────────────────

const pendingChanges = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();

async function didOpen(path: string, text: string) {
  const spec = specFor(path);
  const client = spec && (await clientFor(spec));
  if (!client) return null;
  const uri = toUri(path);
  if (!client.opened.has(uri)) {
    client.opened.set(uri, 1);
    client.notify("textDocument/didOpen", {
      textDocument: { uri, languageId: spec.languages[lspKey(path)], version: 1, text },
    });
  }
  return client;
}

function scheduleChange(path: string, text: () => string) {
  clearTimeout(pendingChanges.get(path)?.timer);
  const send = async () => {
    pendingChanges.delete(path);
    const spec = specFor(path);
    const client = spec && (await clients.get(spec.name));
    const uri = toUri(path);
    const version = client?.opened.get(uri);
    if (!client || version === undefined) return;
    client.opened.set(uri, version + 1);
    client.notify("textDocument/didChange", { textDocument: { uri, version: version + 1 }, contentChanges: [{ text: text() }] });
  };
  pendingChanges.set(path, { timer: setTimeout(send, 200), send });
}

/** Envoie tout de suite une modification en attente (avant une requête). */
function flush(path: string) {
  const p = pendingChanges.get(path);
  if (!p) return;
  clearTimeout(p.timer);
  p.send();
}

editorHooks.saved.push((path, text) => {
  flush(path);
  const spec = specFor(path);
  void clients.get(spec?.name ?? "")?.then((c) => c?.opened.has(toUri(path)) && c.notify("textDocument/didSave", { textDocument: { uri: toUri(path) }, text }));
});

editorHooks.closed.push((path) => {
  pendingChanges.delete(path);
  const spec = specFor(path);
  void clients.get(spec?.name ?? "")?.then((c) => {
    const uri = toUri(path);
    if (c?.opened.delete(uri)) c.notify("textDocument/didClose", { textDocument: { uri } });
  });
});

/** Client prêt pour le document de la vue, modifications envoyées. */
export async function readyClient(view: EditorView) {
  const path = view.state.facet(docPath);
  if (!path) return null;
  const client = await didOpen(path, view.state.doc.toString());
  flush(path);
  return client ? { client, uri: toUri(path) } : null;
}

/** Symboles du document (arbre DocumentSymbol ou liste SymbolInformation), `null` sans serveur. */
export async function documentSymbols(view: EditorView): Promise<any[] | null> {
  const path = view.state.facet(docPath);
  if (!path || !specFor(path)) return null;
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.documentSymbolProvider) return null;
  return ready.client.request("textDocument/documentSymbol", { textDocument: { uri: ready.uri } }).catch(() => null);
}

// ── Diagnostics ─────────────────────────────────────────────────────────────

export interface LspDiagnostic {
  range: Range;
  severity?: number;
  message: string;
  source?: string;
  code?: string | number;
}

/** Diagnostics par chemin normalisé. */
export const [diagnostics, setDiagnosticsStore] = createStore<Record<string, LspDiagnostic[]>>({});

export const [problemCounts, setProblemCounts] = createSignal({ errors: 0, warnings: 0 });

// Diagnostics des serveurs de langage et des tâches, fusionnés par fichier dans `diagnostics`.
const lspRaw: Record<string, LspDiagnostic[]> = {};
/** Diagnostics venus d'ailleurs que le LSP (tâches, tests), par origine puis par fichier. */
const extraRaw: Record<string, Record<string, LspDiagnostic[]>> = {};
const extraFor = (key: string) => Object.values(extraRaw).flatMap((byPath) => byPath[key] ?? []);
function mergedExtra() {
  const out: Record<string, LspDiagnostic[]> = {};
  for (const byPath of Object.values(extraRaw)) for (const [k, list] of Object.entries(byPath)) (out[k] ??= []).push(...list);
  return out;
}

function publish(key: string) {
  setDiagnosticsStore(key, reconcile([...(lspRaw[key] ?? []), ...extraFor(key)]));
  eachView((v) => {
    const path = v.state.facet(docPath);
    if (path && norm(path) === key) applyDiagnostics(v);
  });
}

function receiveDiagnostics(uri: string, list: LspDiagnostic[]) {
  const key = norm(fromUri(uri));
  lspRaw[key] = list;
  publish(key);
  recount();
}

/** Remplace les problèmes relevés dans la sortie des tâches (clés : chemins absolus). */
export function setTaskDiagnostics(byPath: Record<string, LspDiagnostic[]>, owner = "task") {
  const next: Record<string, LspDiagnostic[]> = {};
  for (const [path, list] of Object.entries(byPath)) next[norm(path)] = list;
  const keys = new Set([...Object.keys(extraRaw[owner] ?? {}), ...Object.keys(next)]);
  extraRaw[owner] = next;
  for (const key of keys) publish(key);
  recount();
}

function recount() {
  let errors = 0;
  let warnings = 0;
  for (const items of Object.values(diagnostics))
    for (const d of items) {
      if ((d.severity ?? 1) === 1) errors++;
      else if (d.severity === 2) warnings++;
    }
  setProblemCounts({ errors, warnings });
}

const SEVERITY = ["error", "error", "warning", "info", "hint"] as const;

/** Un diagnostic sans largeur (tâches, tests, certains serveurs) couvre le mot qui commence là, ou
 * le contenu de la ligne s'il tombe dans l'indentation, pour rester visible. */
function widen(view: EditorView, from: number, to: number): [number, number] {
  if (to > from) return [from, to];
  const line = view.state.doc.lineAt(from);
  if (!line.text.slice(0, from - line.from).trim() && /^\s/.test(line.text.slice(from - line.from))) {
    const start = line.from + line.text.length - line.text.trimStart().length;
    return start < line.to ? [start, line.from + line.text.trimEnd().length] : [from, from];
  }
  const word = view.state.wordAt(from);
  return [from, word && word.from === from ? word.to : Math.min(line.to, from + 1)];
}

function applyDiagnostics(view: EditorView) {
  const path = view.state.facet(docPath);
  if (!path) return;
  const doc = view.state.doc;
  const list: Diagnostic[] = (diagnostics[norm(path)] ?? []).map((d) => {
    const start = toOffset(doc, d.range.start);
    const [from, to] = widen(view, start, Math.max(start, toOffset(doc, d.range.end)));
    return {
      from,
      to,
      severity: SEVERITY[d.severity ?? 1] ?? "error",
      message: d.message,
      source: [d.source, d.code].filter((x) => x !== undefined && x !== "").join(" ") || undefined,
      actions: [
        {
          name: "Corriger avec Claude",
          apply: () => askClaude(diagnosticPrompt(relativeTo(workspace(), path), d.range.start.line + 1, d.message, d.source), true),
        },
      ],
    };
  });
  view.dispatch(setDiagnostics(view.state, list));
}

// ── Complétion ──────────────────────────────────────────────────────────────

const KINDS: Record<number, string> = {
  2: "method", 3: "function", 4: "function", 5: "property", 6: "variable", 7: "class", 8: "interface",
  9: "namespace", 10: "property", 12: "constant", 13: "enum", 14: "keyword", 15: "text", 20: "enum",
  21: "constant", 22: "type", 25: "type",
};

const docText = (doc: any): string | undefined => (typeof doc === "string" ? doc : doc?.value) || undefined;

type LspClient = NonNullable<Awaited<ReturnType<typeof readyClient>>>["client"];

/** Complète un élément (documentation, imports, snippet d'appel) quand le serveur le permet ; un seul appel par élément. */
function resolver(client: LspClient, item: any) {
  let pending: Promise<any> | undefined;
  const state = {
    /** Élément résolu, s'il est déjà arrivé (la documentation affichée l'a demandé). */
    value: undefined as any,
    get: (): Promise<any> =>
      (pending ??= (
        client.capabilities.completionProvider?.resolveProvider
          ? client.request("completionItem/resolve", item).then((r: any) => r ?? item, () => item)
          : Promise.resolve(item)
      ).then((r: any) => (state.value = r))),
  };
  return state;
}

/** Applique des TextEdit LSP calculés sur `doc` (imports automatiques…), en une transaction. */
function applyAdditionalEdits(view: EditorView, doc: Text, edits: any[] | undefined) {
  if (!edits?.length) return;
  const changes = view.state.changes(
    edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText })),
  );
  view.dispatch({ changes, userEvent: "input.complete" });
}

function completionInfo(resolve: () => Promise<any>) {
  return async () => {
    const item = await resolve();
    const doc = docText(item.documentation);
    if (!doc && !item.detail) return null;
    const md = [item.detail && "```\n" + item.detail + "\n```", doc].filter(Boolean).join("\n\n");
    const el = renderMarkdown(md);
    el.classList.add("cm-lsp-completion-info");
    return el;
  };
}

/** Les lettres de `typed` apparaissent-elles dans `text`, dans l'ordre ? */
function fuzzyIncludes(text: string, typed: string): boolean {
  let i = 0;
  for (const c of text) if (c === typed[i]) i++;
  return i >= typed.length;
}

const springSource = (ctx: CompletionContext) => springCompletion(ctx, ctx.state.facet(docPath) ?? "");

/** Complétion des extensions (`language-provider.complete`) ; Atlas filtre selon les lettres tapées. */
async function extensionCompletion(ctx: CompletionContext): Promise<CompletionResult | null> {
  const path = ctx.state.facet(docPath);
  const provider = providerFor("completion", path);
  if (!provider || !path) return null;
  const word = ctx.matchBefore(/[\w$]*/);
  if (!ctx.explicit && (!word || word.from === word.to)) return null;
  const items = await provider.complete(path, ctx.state.doc.toString(), toPosition(ctx.state.doc, ctx.pos)).catch(() => []);
  if (!items.length || ctx.aborted) return null;
  return {
    from: word?.from ?? ctx.pos,
    options: items.map(
      (item): Completion => ({
        label: item.label,
        detail: item.detail ?? undefined,
        type: item.kind === "snippet" ? "text" : item.kind,
        apply: (v, completion, from, to) => {
          const text = item.insertText ?? item.label;
          if (item.kind === "snippet") snippet(lspSnippetToCodeMirror(text))(v, completion, from, to);
          else v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.complete" });
        },
      }),
    ),
    validFor: /^[\w$]*$/,
  };
}

async function completion(ctx: CompletionContext): Promise<CompletionResult | null> {
  const view = (ctx as { view?: EditorView }).view;
  if (!view) return null;
  const word = ctx.matchBefore(/[\w$]*/);
  const before = ctx.state.sliceDoc(ctx.pos - 1, ctx.pos);
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.completionProvider) return null;
  const client = ready.client;
  const triggers: string[] = client.capabilities.completionProvider.triggerCharacters ?? [];
  const triggered = triggers.includes(before);
  if (!ctx.explicit && !triggered && (!word || word.from === word.to)) return null;
  const result = await client
    .request("textDocument/completion", {
      textDocument: { uri: ready.uri },
      position: toPosition(ctx.state.doc, ctx.pos),
      context: triggered ? { triggerKind: 2, triggerCharacter: before } : { triggerKind: 1 },
    })
    .catch(() => null);
  if (!result || ctx.aborted) return null;
  const requestDoc = ctx.state.doc;
  // Les serveurs renvoient parfois des milliers d'éléments (globaux du DOM, puis imports automatiques
  // en fin de liste) : on ne garde que ceux qui contiennent les lettres tapées, dans l'ordre, puis on trie.
  const typed = (word?.text ?? "").toLowerCase();
  const items: any[] = (Array.isArray(result) ? result : (result.items ?? []))
    .filter((it: any) => fuzzyIncludes((it.filterText ?? it.label).toLowerCase(), typed))
    .sort((a: any, b: any) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label))
    .slice(0, 2000);
  return {
    from: word?.from ?? ctx.pos,
    options: items.map((item, i): Completion => {
      const resolve = resolver(client, item);
      return {
        label: item.label,
        detail: item.labelDetails?.detail ?? item.detail ?? item.labelDetails?.description,
        info: completionInfo(resolve.get),
        type: KINDS[item.kind],
        boost: 99 - Math.floor((i * 198) / Math.max(items.length, 1)),
        apply: (v, completion, from, to) => {
          // L'élément résolu peut porter le snippet d'appel (« foo($1) ») ou les imports.
          const it = resolve.value ?? item;
          const edit = it.textEdit;
          const range = edit?.range ?? edit?.replace;
          const text: string = edit?.newText ?? it.insertText ?? it.label;
          const isSnippet = it.insertTextFormat === 2;
          // La plage du serveur vaut pour le document de la requête : on garde son début
          // (avant le curseur) et la partie qu'elle couvre après le curseur.
          const start = range ? Math.min(toOffset(requestDoc, range.start), from) : from;
          const end = range ? to + Math.max(0, toOffset(requestDoc, range.end) - ctx.pos) : to;
          if (isSnippet) snippet(lspSnippetToCodeMirror(text))(v, completion, start, Math.min(end, v.state.doc.length));
          else
            v.dispatch({
              changes: { from: start, to: Math.min(end, v.state.doc.length), insert: text },
              selection: { anchor: start + text.length },
              userEvent: "input.complete",
            });
          // Imports automatiques : modifications annexes (souvent connues seulement après résolution).
          const docBefore = v.state.doc;
          if (it.additionalTextEdits || resolve.value) applyAdditionalEdits(v, requestDoc, it.additionalTextEdits);
          else void resolve.get().then((r) => v.state.doc === docBefore && applyAdditionalEdits(v, requestDoc, r.additionalTextEdits));
        },
      };
    }),
    // Liste incomplète (imports automatiques de tsserver…) : on redemande à chaque frappe.
    validFor: result.isIncomplete ? undefined : /^[\w$]*$/,
  };
}

// ── Survol ──────────────────────────────────────────────────────────────────

function hoverText(contents: any): string {
  if (!contents) return "";
  if (Array.isArray(contents)) return contents.map(hoverText).filter(Boolean).join("\n\n");
  if (typeof contents === "string") return contents;
  return contents.kind === "markdown" || contents.language === undefined ? contents.value : "```\n" + contents.value + "\n```";
}

/** Markdown minimal : blocs de code en <pre>, le reste en paragraphes. */
function renderMarkdown(md: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "cm-lsp-hover";
  md.split(/```[\w-]*\n?/).forEach((part, i) => {
    const text = part.trim();
    if (!text) return;
    const el = document.createElement(i % 2 ? "pre" : "p");
    el.textContent = i % 2 ? text : text.replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1");
    root.append(el);
  });
  return root;
}

async function serverHover(view: EditorView, pos: number): Promise<{ text: string; range?: Range } | null> {
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.hoverProvider) return null;
  const result = await ready.client
    .request("textDocument/hover", { textDocument: { uri: ready.uri }, position: toPosition(view.state.doc, pos) })
    .catch(() => null);
  const text = hoverText(result?.contents).trim();
  return text ? { text, range: result.range as Range | undefined } : null;
}

/** Survol des extensions (`language-provider.hover`), à la suite de celui du serveur. */
async function extensionHover(view: EditorView, pos: number): Promise<string[]> {
  const path = view.state.facet(docPath);
  const provider = providerFor("hover", path);
  if (!provider || !path) return [];
  return provider.hover(path, view.state.doc.toString(), toPosition(view.state.doc, pos)).catch(() => []);
}

const hover = hoverTooltip(
  async (view, pos) => {
    const [server, extra] = await Promise.all([serverHover(view, pos), extensionHover(view, pos)]);
    const text = [server?.text, ...extra].filter(Boolean).join("\n\n").trim();
    if (!text) return null;
    const range = server?.range;
    return {
      pos: range ? toOffset(view.state.doc, range.start) : pos,
      end: range ? toOffset(view.state.doc, range.end) : pos,
      above: true,
      create: () => ({ dom: renderMarkdown(text) }),
    };
  },
  { hoverTime: 350 },
);

// ── Définition, formatage ───────────────────────────────────────────────────

export type JumpKind = "definition" | "typeDefinition" | "implementation";

const JUMPS: Record<JumpKind, { capability: string; none: string; title: string }> = {
  definition: { capability: "definitionProvider", none: "Aucune définition trouvée.", title: "Définitions" },
  typeDefinition: { capability: "typeDefinitionProvider", none: "Aucune définition de type trouvée.", title: "Définition de type" },
  implementation: { capability: "implementationProvider", none: "Aucune implémentation trouvée.", title: "Implémentations" },
};

/** Location ou LocationLink du serveur → position dans un fichier (lignes depuis 1). */
export function toLocation(l: any): Location & { endLine: number; endColumn: number } {
  const uri: string = l.targetUri ?? l.uri;
  const range: Range = l.targetSelectionRange ?? l.range ?? l.targetRange;
  return {
    path: fromUri(uri),
    line: range.start.line + 1,
    column: range.start.character,
    endLine: range.end.line + 1,
    endColumn: range.end.character,
  };
}

/** Emplacements renvoyés par le serveur pour un saut, ou null s'il ne sait pas faire. */
export async function locationsAt(view: EditorView, pos: number, kind: JumpKind | "references"): Promise<ReturnType<typeof toLocation>[] | null> {
  const ready = await readyClient(view);
  const capability = kind === "references" ? "referencesProvider" : JUMPS[kind].capability;
  if (!ready?.client.capabilities[capability]) return null;
  const params: any = { textDocument: { uri: ready.uri }, position: toPosition(view.state.doc, pos) };
  if (kind === "references") params.context = { includeDeclaration: true };
  const result = await ready.client.request(`textDocument/${kind}`, params).catch(() => null);
  const list: any[] = Array.isArray(result) ? result : result ? [result] : [];
  // Classes des bibliothèques (jdt://) : source attachée ou décompilée, écrite dans un cache local.
  for (const l of list) {
    const key = l.targetUri ? "targetUri" : "uri";
    if (typeof l[key] === "string" && l[key].startsWith("jdt://")) l[key] = await classFileUri(ready.client, l[key]).catch(() => l[key]);
  }
  return list.map(toLocation).filter((l) => !l.path.startsWith("jdt://"));
}

/** Fichier du cache où JDT LS a rendu une classe de bibliothèque (source attachée ou décompilée). */
async function classFileUri(client: Client, uri: string): Promise<string> {
  const text = await client.request("java/classFileContents", { uri });
  if (typeof text !== "string" || !text) throw new Error("contenu indisponible");
  const name = classFileName(uri);
  const path = await invoke<string>("jdt_source_path", { name });
  await fs.writeFile(path, text);
  return toUri(path);
}

/** Plusieurs résultats : affichés dans l'aperçu intégré (fourni par peek.ts). */
export const jumpHooks = { many: null as null | ((view: EditorView, pos: number, title: string, items: ReturnType<typeof toLocation>[]) => void) };

async function jumpAt(view: EditorView, pos: number, kind: JumpKind) {
  const items = await locationsAt(view, pos, kind);
  if (items === null) return void notifyWarning("Le serveur de langage ne fournit pas cette information.");
  if (!items.length) return void notifyInfo(JUMPS[kind].none);
  if (items.length > 1 && jumpHooks.many) return jumpHooks.many(view, pos, JUMPS[kind].title, items);
  await openFile(items[0].path, { line: items[0].line, column: items[0].column });
}

const definitionAt = (view: EditorView, pos: number) => jumpAt(view, pos, "definition");

export function goToDefinition(): boolean {
  withView((view) => void jumpAt(view, view.state.selection.main.head, "definition"));
  return true;
}

export function goToTypeDefinition(): boolean {
  withView((view) => void jumpAt(view, view.state.selection.main.head, "typeDefinition"));
  return true;
}

export function goToImplementation(): boolean {
  withView((view) => void jumpAt(view, view.state.selection.main.head, "implementation"));
  return true;
}

export function formatDocument(): boolean {
  withView(async (view) => {
    const problem = await formatView(view);
    if (problem) setError(problem);
  });
  return true;
}

editorHooks.beforeSave.push(async (path) => {
  let target: EditorView | null = null;
  withView((v) => (target = v.state.facet(docPath) === path ? v : null));
  if (target && (specFor(path) || providerFor("formatting", path))) await formatView(target);
});

/** Formate le document de la vue ; renvoie un message si c'est impossible. */
async function formatView(view: EditorView): Promise<string | null> {
  {
    const ready = await readyClient(view);
    // Sans serveur qui formate : l'extension qui déclare formater ce langage.
    if (!ready?.client.capabilities.documentFormattingProvider) {
      const path = view.state.facet(docPath);
      const provider = providerFor("formatting", path);
      if (provider && path) {
        const before = view.state.doc;
        const edits = await provider.format(path, before.toString()).catch(() => null);
        if (!edits?.length || view.state.doc !== before) return null;
        view.dispatch({
          changes: edits.map((e) => ({ from: toOffset(before, e.range.start), to: toOffset(before, e.range.end), insert: e.newText.replace(/\r\n?/g, "\n") })),
          userEvent: "format",
        });
        return null;
      }
    }
    if (!ready) return "Aucun serveur de langage pour ce fichier.";
    if (!ready.client.capabilities.documentFormattingProvider) return `${ready.client.spec.name} ne sait pas formater.`;
    const tabSize = view.state.facet(EditorState.tabSize);
    const edits: { range: Range; newText: string }[] | null = await ready.client
      .request("textDocument/formatting", { textDocument: { uri: ready.uri }, options: { tabSize, insertSpaces: true } })
      .catch((e) => (setError(String(e)), null));
    if (!edits?.length) return null;
    const doc = view.state.doc;
    view.dispatch({
      changes: edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText.replace(/\r\n?/g, "\n") })),
      userEvent: "format",
    });
    return null;
  }
}

// ── Modifications multi-fichiers (renommage, actions de code) ───────────────

interface TextEdit {
  range: Range;
  newText: string;
}

/** Applique un WorkspaceEdit dans l'éditeur : les fichiers touchés s'ouvrent, modifiés et non enregistrés. */
export async function applyWorkspaceEdit(edit: any): Promise<boolean> {
  if (!edit) return false;
  const byUri = new Map<string, TextEdit[]>();
  for (const [uri, edits] of Object.entries(edit.changes ?? {})) byUri.set(uri, edits as TextEdit[]);
  for (const change of edit.documentChanges ?? []) {
    // Création, renommage, suppression de fichiers : pas encore pris en charge.
    if (!change.textDocument || !change.edits) continue;
    byUri.set(change.textDocument.uri, [...(byUri.get(change.textDocument.uri) ?? []), ...change.edits]);
  }
  const previous = activePath();
  for (const [uri, edits] of byUri) {
    await openFile(fromUri(uri));
    withView((view) => {
      const doc = view.state.doc;
      view.dispatch({
        changes: edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText.replace(/\r\n?/g, "\n") })),
        userEvent: "lsp.edit",
      });
    });
  }
  if (previous && byUri.size > 1) await openFile(previous);
  return byUri.size > 0;
}

// ── Références ──────────────────────────────────────────────────────────────

export interface Location {
  path: string;
  line: number;
  column: number;
}

/** Dernière recherche de références (vue latérale « Références »). */
export const [references, setReferences] = createSignal<{ title: string; items: Location[] } | null>(null);

async function findReferences(view: EditorView) {
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.referencesProvider) return void notifyWarning("Le serveur de langage ne fournit pas les références.");
  const pos = view.state.selection.main.head;
  const word = view.state.wordAt(pos);
  const result: any[] | null = await ready.client
    .request("textDocument/references", {
      textDocument: { uri: ready.uri },
      position: toPosition(view.state.doc, pos),
      context: { includeDeclaration: true },
    })
    .catch(() => null);
  const items = (result ?? []).map((l) => ({ path: fromUri(l.uri), line: l.range.start.line + 1, column: l.range.start.character }));
  setReferences({ title: word ? view.state.sliceDoc(word.from, word.to) : "symbole", items });
  showSidebar("refs");
}

export function showReferences(): boolean {
  withView((view) => void findReferences(view));
  return true;
}

// ── Renommage ───────────────────────────────────────────────────────────────

async function renameAt(view: EditorView) {
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.renameProvider) return void notifyWarning("Le serveur de langage ne sait pas renommer.");
  const pos = view.state.selection.main.head;
  const word = view.state.wordAt(pos);
  if (!word) return void notifyInfo("Placez le curseur sur un symbole à renommer.");
  const position = toPosition(view.state.doc, pos);
  const old = view.state.sliceDoc(word.from, word.to);
  const newName = await promptText(`Renommer « ${old} » dans tout le projet`, old);
  if (!newName || newName === old) return;
  const edit = await ready.client
    .request("textDocument/rename", { textDocument: { uri: ready.uri }, position, newName })
    .catch((e) => (setError(String(e)), null));
  if (edit && !(await applyWorkspaceEdit(edit))) setError(`Rien à renommer pour « ${old} ».`);
}

export function renameSymbol(): boolean {
  withView((view) => void renameAt(view));
  return true;
}

// ── Actions de code (Ctrl+.) ────────────────────────────────────────────────

function execCommand(client: Client, command: { command: string; arguments?: unknown[] }) {
  return client
    .request("workspace/executeCommand", { command: command.command, arguments: command.arguments })
    .catch((e) => setError(String(e)));
}

async function runCodeAction(client: Client, action: any) {
  if (typeof action.command === "string") return execCommand(client, action); // simple Command
  let resolved = action;
  if (!resolved.edit && client.capabilities.codeActionProvider?.resolveProvider) {
    resolved = await client.request("codeAction/resolve", action).catch(() => action);
  }
  if (resolved.edit) await applyWorkspaceEdit(resolved.edit);
  if (resolved.command) await execCommand(client, resolved.command);
}

/** Familles d'actions : `refactor` (extraire, déplacer…) ou `source.organizeImports`. */
/** Actions des extensions (`language-provider.code-actions`) sur la sélection. */
async function extensionActions(view: EditorView): Promise<{ label: string; run: () => void }[]> {
  const path = view.state.facet(docPath);
  const provider = providerFor("codeActions", path);
  if (!provider || !path) return [];
  const doc = view.state.doc;
  const { from, to } = view.state.selection.main;
  const actions = await provider.codeActions(path, doc.toString(), { start: toPosition(doc, from), end: toPosition(doc, to) }).catch(() => []);
  return actions.map((a) => ({
    label: `${a.title} · ${a.extensionName}`,
    run: () => {
      if (a.edits.length && view.state.doc === doc)
        view.dispatch({
          changes: a.edits.map((e) => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText.replace(/\r\n?/g, "\n") })),
          userEvent: "extension.edit",
        });
      if (a.command) provider.runCommand(a.extension, a.command);
    },
  }));
}

function actionMenu(view: EditorView, items: { label: string; disabled?: boolean; run: () => void }[]) {
  const coords = view.coordsAtPos(view.state.selection.main.head);
  const at = { clientX: coords?.left ?? 200, clientY: coords?.bottom ?? 200, preventDefault() {}, stopPropagation() {} } as MouseEvent;
  openMenu(at, items);
}

async function codeActionsAt(view: EditorView, only?: string[]) {
  const [ready, extra] = await Promise.all([readyClient(view), only ? Promise.resolve([]) : extensionActions(view)]);
  if (!ready?.client.capabilities.codeActionProvider) {
    if (extra.length) return actionMenu(view, extra.slice(0, 40));
    return setError("Le serveur de langage ne propose pas d'actions de code.");
  }
  const { from, to } = view.state.selection.main;
  const doc = view.state.doc;
  const path = view.state.facet(docPath) ?? "";
  const nearby = (diagnostics[norm(path)] ?? []).filter(
    (d) => toOffset(doc, d.range.start) <= to && toOffset(doc, d.range.end) >= from,
  );
  const actions: any[] =
    (await ready.client
      .request("textDocument/codeAction", {
        textDocument: { uri: ready.uri },
        range: { start: toPosition(doc, from), end: toPosition(doc, to) },
        context: { diagnostics: nearby, triggerKind: 1, ...(only ? { only } : {}) },
      })
      .catch(() => null)) ?? [];
  // Certains serveurs ignorent `only` : on filtre aussi de notre côté.
  const wanted = only ? actions.filter((a) => typeof a.kind === "string" && only.some((k) => a.kind === k || a.kind.startsWith(`${k}.`))) : actions;
  if (only?.includes("source.organizeImports")) {
    if (!wanted.length) return void notifyInfo("Le serveur de langage ne sait pas organiser les imports de ce fichier.");
    return void runCodeAction(ready.client, wanted[0]);
  }
  if (!wanted.length && !extra.length) return void notifyInfo(only ? "Aucune refactorisation possible ici. Sélectionnez le code à extraire." : "Aucune action de code ici.");
  wanted.sort((a, b) => Number(!!b.isPreferred) - Number(!!a.isPreferred));
  actionMenu(view, [
    ...wanted.slice(0, 40).map((a) => ({
      label: (a.isPreferred ? "★ " : "") + a.title,
      disabled: !!a.disabled,
      run: () => void runCodeAction(ready.client, a),
    })),
    ...extra.slice(0, 20),
  ]);
}

export function showCodeActions(): boolean {
  withView((view) => void codeActionsAt(view));
  return true;
}

/** Refactorisations du serveur (extraire une fonction, une variable, une constante…). */
export function showRefactorings(): boolean {
  withView((view) => void codeActionsAt(view, ["refactor"]));
  return true;
}

export function organizeImports(): boolean {
  withView((view) => void codeActionsAt(view, ["source.organizeImports"]));
  return true;
}

// ── Symboles du fichier (Ctrl+Shift+O) ──────────────────────────────────────



export interface DocSymbol {
  label: string;
  detail: string;
  line: number;
  column: number;
}

/** Symboles du fichier actif, lus par la palette en mode « @ ». */
export const [docSymbols, setDocSymbols] = createSignal<DocSymbol[]>([]);

function flattenSymbols(items: any[], container = "", out: DocSymbol[] = []): DocSymbol[] {
  for (const s of items) {
    const range: Range = s.selectionRange ?? s.range ?? s.location?.range;
    const parent = container || s.containerName || "";
    out.push({
      label: s.name,
      detail: [SYMBOL_KINDS[s.kind] ?? "", parent].filter(Boolean).join(" · "),
      line: range.start.line + 1,
      column: range.start.character,
    });
    if (s.children?.length) flattenSymbols(s.children, parent ? `${parent}.${s.name}` : s.name, out);
  }
  return out;
}

async function symbolsOf(view: EditorView) {
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.documentSymbolProvider) return setError("Le serveur de langage ne fournit pas les symboles.");
  const result: any[] | null = await ready.client
    .request("textDocument/documentSymbol", { textDocument: { uri: ready.uri } })
    .catch(() => null);
  const list = flattenSymbols(result ?? []);
  list.sort((a, b) => a.line - b.line);
  setDocSymbols(list);
  setPalette("@");
}

export function showSymbols(): boolean {
  withView((view) => void symbolsOf(view));
  return true;
}

// ── Symboles du projet (Ctrl+T) ─────────────────────────────────────────────

export interface WorkspaceSymbol {
  label: string;
  detail: string;
  path: string;
  /** Lignes depuis 1 ; null tant que le serveur n'a pas résolu la position. */
  line: number | null;
  column: number;
  /** Pour `workspaceSymbol/resolve` quand la position manque. */
  raw: any;
  client: Client;
}

/** Symboles de tous les serveurs démarrés dont le nom correspond à `query`. */
export async function workspaceSymbols(query: string): Promise<WorkspaceSymbol[] | null> {
  const list = (await readyClients()).filter((c) => c.capabilities.workspaceSymbolProvider);
  if (!list.length) return null;
  const root = workspace();
  const results = await Promise.all(
    list.map(async (client) => {
      const items: any[] = (await client.request("workspace/symbol", { query }).catch(() => null)) ?? [];
      return items.map((s): WorkspaceSymbol => {
        const path = fromUri(s.location.uri);
        const range: Range | undefined = s.location.range;
        return {
          label: s.name,
          detail: [SYMBOL_KINDS[s.kind] ?? "", s.containerName, relativeTo(root, path)].filter(Boolean).join(" · "),
          path,
          line: range ? range.start.line + 1 : null,
          column: range ? range.start.character : 0,
          raw: s,
          client,
        };
      });
    }),
  );
  return results.flat();
}

/** Ouvre un symbole du projet, en demandant sa position au serveur si besoin. */
export async function openWorkspaceSymbol(s: WorkspaceSymbol) {
  let { line, column } = s;
  if (line === null && s.client.capabilities.workspaceSymbolProvider?.resolveProvider) {
    const resolved = await s.client.request("workspaceSymbol/resolve", s.raw).catch(() => null);
    const range: Range | undefined = resolved?.location?.range;
    if (range) ({ line, column } = { line: range.start.line + 1, column: range.start.character });
  }
  await openFile(s.path, line === null ? undefined : { line, column });
}

// ── Fil d'Ariane ────────────────────────────────────────────────────────────

/** Symboles qui contiennent le curseur de l'éditeur principal, du plus large au plus précis. */
export type { Crumb };
export const [crumbs, setCrumbs] = createSignal<{ path: string; items: Crumb[] }>({ path: "", items: [] });
let crumbTree: { path: string; items: any[] } | null = null;
let crumbTimer = 0;

function scheduleCrumbs(view: EditorView, stale: boolean) {
  if (stale) crumbTree = null;
  clearTimeout(crumbTimer);
  crumbTimer = window.setTimeout(() => void updateCrumbs(view), stale ? 600 : 120);
}

async function updateCrumbs(view: EditorView) {
  const path = view.state.facet(docPath);
  if (!path || !isPrimaryView(view)) return;
  if (!specFor(path)) return setCrumbs({ path, items: [] });
  if (crumbTree?.path !== path) {
    const ready = await readyClient(view);
    if (!ready?.client.capabilities.documentSymbolProvider) return setCrumbs({ path, items: [] });
    const items: any[] | null = await ready.client
      .request("textDocument/documentSymbol", { textDocument: { uri: ready.uri } })
      .catch(() => null);
    crumbTree = { path, items: items ?? [] };
  }
  if (view.state.facet(docPath) !== path) return;
  const pos = toPosition(view.state.doc, view.state.selection.main.head);
  setCrumbs({ path, items: chainAt(crumbTree.items, pos) });
}



// ── Aide à la signature ─────────────────────────────────────────────────────

const setSignature = StateEffect.define<Tooltip | null>();

const signatureField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) return e.value;
    if (!value) return value;
    if (tr.docChanged) value = { ...value, pos: tr.changes.mapPos(value.pos) };
    // Fermée quand le curseur quitte la ligne.
    const doc = tr.state.doc;
    if (doc.lineAt(tr.state.selection.main.head).number !== doc.lineAt(Math.min(value.pos, doc.length)).number) return null;
    return value;
  },
  provide: (f) => showTooltip.from(f),
});

function signatureDom(help: any): HTMLElement | null {
  const sig = help?.signatures?.[help.activeSignature ?? 0] ?? help?.signatures?.[0];
  if (!sig) return null;
  const dom = document.createElement("div");
  dom.className = "cm-lsp-signature";
  const head = document.createElement("div");
  head.className = "cm-lsp-signature-label";
  const label: string = sig.label;
  const param = sig.parameters?.[sig.activeParameter ?? help.activeParameter ?? 0];
  let range: [number, number] | null = null;
  if (Array.isArray(param?.label)) range = param.label;
  else if (typeof param?.label === "string") {
    const i = label.indexOf(param.label);
    if (i >= 0) range = [i, i + param.label.length];
  }
  if (range) {
    const strong = document.createElement("strong");
    strong.textContent = label.slice(range[0], range[1]);
    head.append(label.slice(0, range[0]), strong, label.slice(range[1]));
  } else head.textContent = label;
  dom.append(head);
  const docs = docText(param?.documentation) ?? docText(sig.documentation);
  if (docs) dom.append(renderMarkdown(docs));
  return dom;
}

async function requestSignature(view: EditorView, trigger: string) {
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.signatureHelpProvider) return;
  const pos = view.state.selection.main.head;
  const help = await ready.client
    .request("textDocument/signatureHelp", {
      textDocument: { uri: ready.uri },
      position: toPosition(view.state.doc, pos),
      context: { triggerKind: 2, triggerCharacter: trigger, isRetrigger: !!view.state.field(signatureField, false) },
    })
    .catch(() => null);
  const dom = signatureDom(help);
  view.dispatch({ effects: setSignature.of(dom ? { pos, above: true, create: () => ({ dom }) } : null) });
}

/** Nom du serveur et état pour le fichier, ou null s'il n'y en a pas au catalogue. */
export function serverInfo(path: string) {
  const spec = specFor(path);
  return spec
    ? { name: spec.name, status: lspStatus[spec.name] as Status | undefined, install: spec.install, manual: !!spec.manual, error: lspErrors[spec.name] }
    : null;
}

/**
 * Installation guidée d'un serveur absent : le catalogue des commandes est côté Rust (on ne
 * transmet que le nom), on montre la commande, on l'exécute, puis on démarre le serveur pour
 * les éditeurs visibles (les autres le démarrent quand on y revient).
 */
export async function installServer(name: string): Promise<void> {
  const spec = allSpecs().find((s) => s.name === name);
  if (!spec || lspStatus[name] === "installing") return;
  const plan = await invoke<string | null>("lsp_install_plan", { name });
  if (!plan) {
    notifyInfo(t("Installation de {name} : {how}", { name, how: spec.install }));
    return;
  }
  // Confirmation dans l'application, pas dans un dialogue natif : celui-ci prend le focus
  // aux autres fenêtres, et une touche Entrée tapée ailleurs lancerait l'installation.
  notify(t("Installer le serveur de langage {name} ? Commande : {plan}", { name, plan }), {
    kind: "warning",
    timeout: 30000,
    actions: [
      { label: t("Installer"), run: () => void runInstall(name) },
      { label: t("Annuler"), run: () => {} },
    ],
  });
}

async function runInstall(name: string) {
  if (lspStatus[name] === "installing") return;
  setLspStatus(name, "installing");
  notifyInfo(t("Installation de {name}…", { name }));
  try {
    appendOutput(name, await withJob(name, t("Installation…"), () => invoke<string>("lsp_install", { name })));
  } catch (e) {
    setLspStatus(name, "missing");
    appendOutput(name, String(e));
    notifyError(String(e), [{ label: t("Voir la sortie"), run: () => (setOutputChannel(name), showPanel("output")) }]);
    return;
  }
  setLspStatus(name, "starting");
  let found = false;
  eachView((v) => {
    const path = v.state.facet(docPath);
    if (path && specFor(path)?.name === name) {
      found = true;
      void didOpen(path, v.state.doc.toString()).then(() => setTimeout(() => applyDiagnostics(v)));
    }
  });
  if (!found) setLspStatus(name, "stopped");
  const client = found ? await clients.get(name) : null;
  if (found && !client && lspStatus[name] === "missing")
    notifyWarning(t("{name} est installé mais reste introuvable : redémarrez Atlas pour relire le PATH.", { name }));
  else notifyInfo(t("{name} est installé.", { name }));
}

// ── Indications en ligne (inlay hints) ──────────────────────────────────────

class InlayWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly tip: string,
    readonly pad: string,
  ) {
    super();
  }
  eq(other: InlayWidget) {
    return other.text === this.text && other.pad === this.pad;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-inlay-hint" + this.pad;
    el.textContent = this.text;
    if (this.tip) el.title = this.tip;
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const setInlays = StateEffect.define<DecorationSet>();
const inlayField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setInlays)) return e.value;
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

const inlayLabel = (label: any): string =>
  typeof label === "string" ? label : (label ?? []).map((part: any) => part.value).join("");

async function requestInlays(view: EditorView) {
  const clear = () => view.state.field(inlayField).size && view.dispatch({ effects: setInlays.of(Decoration.none) });
  if (!settings["editor.inlayHints"]) return clear();
  const ready = await readyClient(view);
  if (!ready?.client.capabilities.inlayHintProvider) return;
  const doc = view.state.doc;
  const { from, to } = view.viewport;
  const hints: any[] | null = await ready.client
    .request("textDocument/inlayHint", {
      textDocument: { uri: ready.uri },
      range: { start: toPosition(doc, from), end: toPosition(doc, to) },
    })
    .catch(() => null);
  // Document modifié entre-temps : la prochaine mise à jour redemandera.
  if (!hints || view.state.doc !== doc || !view.dom.isConnected) return;
  const ranges = hints.map((h) => {
    const pad = (h.paddingLeft ? " pad-left" : "") + (h.paddingRight ? " pad-right" : "");
    const widget = new InlayWidget(inlayLabel(h.label), docText(h.tooltip) ?? "", pad);
    return Decoration.widget({ widget, side: 1 }).range(toOffset(doc, h.position));
  });
  view.dispatch({ effects: setInlays.of(Decoration.set(ranges, true)) });
}

/** Rappel à chaque changement de `source` (hors premier passage) ; renvoie de quoi arrêter. */
function watch(source: () => unknown, run: () => void): () => void {
  return createRoot((dispose) => {
    createEffect(on(source, run, { defer: true }));
    return dispose;
  });
}

const inlayPlugin = ViewPlugin.define((view) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void requestInlays(view), delay);
  };
  if (view.state.facet(docPath)) schedule(800);
  const stopWatching = watch(() => settings["editor.inlayHints"], () => schedule(0));
  return {
    update(u) {
      if (u.view.state.facet(docPath) && (u.docChanged || u.viewportChanged)) schedule(u.docChanged ? 500 : 200);
    },
    destroy: () => {
      clearTimeout(timer);
      stopWatching();
    },
  };
});

// ── Coloration sémantique ───────────────────────────────────────────────────

const TOKEN_TYPES = [
  "namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable", "property",
  "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment", "string", "number",
  "regexp", "operator", "decorator",
];
const TOKEN_MODIFIERS = [
  "declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification",
  "documentation", "defaultLibrary",
];

/** Étiquettes Lezer par type de jeton : les couleurs viennent du thème actif (highlightingFor). */
function semanticTags(type: string): Tag[] | null {
  switch (type) {
    case "namespace":
      return [tags.namespace];
    case "class":
      return [tags.className];
    case "type":
    case "enum":
    case "interface":
    case "struct":
    case "typeParameter":
      return [tags.typeName];
    case "parameter":
      return [tags.local(tags.variableName)];
    case "property":
      return [tags.propertyName];
    case "enumMember":
      return [tags.constant(tags.propertyName)];
    case "function":
    case "method":
    case "member": // méthodes, dans la légende de tsserver
      return [tags.function(tags.variableName)];
    case "macro":
      return [tags.macroName];
    case "decorator":
      return [tags.meta];
    default:
      return null; // mots-clés, chaînes, nombres… : la coloration syntaxique suffit
  }
}

const setSemantic = StateEffect.define<DecorationSet>();
const semanticField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSemantic)) return e.value;
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Au-delà, le calcul serait trop coûteux pour ce qu'il apporte. */
const SEMANTIC_MAX_LENGTH = 500_000;

async function requestSemantic(view: EditorView) {
  if (!settings["editor.semanticHighlighting"]) {
    if (view.state.field(semanticField).size) view.dispatch({ effects: setSemantic.of(Decoration.none) });
    return;
  }
  const doc = view.state.doc;
  if (doc.length > SEMANTIC_MAX_LENGTH) return;
  const ready = await readyClient(view);
  const legend = ready?.client.capabilities.semanticTokensProvider?.legend;
  const full = ready?.client.capabilities.semanticTokensProvider?.full;
  if (!ready || !legend || !full) return;
  const result = await ready.client
    .request("textDocument/semanticTokens/full", { textDocument: { uri: ready.uri } })
    .catch(() => null);
  if (!result?.data || view.state.doc !== doc || !view.dom.isConnected) return;
  const ranges = [];
  for (const t of decodeSemanticTokens(result.data, legend)) {
    const tagList = semanticTags(t.type);
    const cls = tagList && highlightingFor(view.state, tagList);
    if (!cls) continue;
    const from = toOffset(doc, { line: t.line, character: t.character });
    const to = Math.min(from + t.length, doc.line(Math.min(t.line + 1, doc.lines)).to);
    if (to > from) ranges.push(Decoration.mark({ class: cls }).range(from, to));
  }
  view.dispatch({ effects: setSemantic.of(Decoration.set(ranges, true)) });
}

const semanticPlugin = ViewPlugin.define((view) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void requestSemantic(view), delay);
  };
  if (view.state.facet(docPath)) schedule(900);
  // Les classes de couleur dépendent du thème : on redemande à chaque changement.
  const stopWatching = watch(() => [settings["editor.semanticHighlighting"], activeTheme()], () => schedule(0));
  return {
    update(u) {
      if (u.view.state.facet(docPath) && u.docChanged) schedule(600);
    },
    destroy: () => {
      clearTimeout(timer);
      stopWatching();
    },
  };
});

// ── Extension CodeMirror ────────────────────────────────────────────────────

editorHooks.extensions.push(
  ViewPlugin.define((view) => {
    const path = view.state.facet(docPath);
    if (path && specFor(path)) {
      void didOpen(path, view.state.doc.toString()).then(() => setTimeout(() => applyDiagnostics(view)));
    }
    if (path && isPrimaryView(view)) scheduleCrumbs(view, true);
    return {
      update(u) {
        if (path && isPrimaryView(u.view) && (u.docChanged || u.selectionSet)) scheduleCrumbs(u.view, u.docChanged);
        if (!u.docChanged || !path) return;
        scheduleChange(path, () => u.view.state.doc.toString());
        // Aide à la signature sur « ( » et « , » (ou les déclencheurs du serveur) tapés.
        // Aussi après une complétion qui ouvre une parenthèse : « foo( » de « foo($1) ».
        if (!u.transactions.some((tr) => tr.isUserEvent("input.type") || tr.isUserEvent("input.complete"))) return;
        const head = u.state.selection.main.head;
        const typed = u.state.sliceDoc(head - 1, head);
        if (typed === ")") {
          if (u.state.field(signatureField, false)) queueMicrotask(() => u.view.dispatch({ effects: setSignature.of(null) }));
          return;
        }
        const spec = specFor(path);
        void clients.get(spec?.name ?? "")?.then((c) => {
          const provider = c?.capabilities.signatureHelpProvider;
          if (!provider) return;
          const triggers: string[] = [...(provider.triggerCharacters ?? ["(", ","]), ...(provider.retriggerCharacters ?? [])];
          if (triggers.includes(typed)) void requestSignature(u.view, typed);
        });
      },
    };
  }),
  signatureField,
  inlayField,
  inlayPlugin,
  // Priorité maximale : les marques sont dessinées à l'intérieur de celles de la coloration
  // syntaxique, donc leur couleur l'emporte.
  Prec.highest(semanticField),
  semanticPlugin,
  // Sources stables : l'autocomplétion reconnaît ses sources par identité.
  EditorState.languageData.of(() => [{ autocomplete: completion }, { autocomplete: springSource }, { autocomplete: extensionCompletion }]),
  hover,
  keymap.of([
    { key: "F12", run: goToDefinition },
    { key: "Shift-Alt-F12", run: showReferences },
    { key: "F2", run: renameSymbol },
    { key: "Mod-.", run: showCodeActions },
    { key: "Mod-F12", run: goToImplementation },
    { key: "Shift-Alt-o", run: organizeImports },
    { key: "Mod-Shift-r", run: showRefactorings },
    { key: "Shift-Alt-f", run: formatDocument },
    {
      key: "Escape",
      run: (view) => {
        if (!view.state.field(signatureField, false)) return false;
        view.dispatch({ effects: setSignature.of(null) });
        return true;
      },
    },
  ]),
  EditorView.domEventHandlers({
    mousedown(e, view) {
      if (!(e.ctrlKey || e.metaKey) || e.button !== 0 || e.altKey || e.shiftKey) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return false;
      e.preventDefault();
      void definitionAt(view, pos);
      return true;
    },
  }),
);
