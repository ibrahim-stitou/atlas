// Extensions : lecture des manifestes (Atlas ou VS Code) et conversion des thèmes VS Code.
// Logique pure, sans accès disque : extensions.ts charge les fichiers et enregistre le résultat.
import type { ColorTheme } from "./themes";

export type PackageKind = "atlas" | "vsix";

export interface ThemeContribution {
  id: string;
  label: string;
  dark: boolean;
  path: string;
}
export interface SnippetContribution {
  language: string;
  path: string;
}
export interface LanguageContribution {
  id: string;
  /** Extensions de fichier sans le point, en minuscules (`blade`, `astro`). */
  extensions: string[];
  name: string;
  /** Coloration empruntée à un langage intégré, désigné par une de ses extensions (`html`). */
  grammar?: string;
  /** Portée de la grammaire TextMate de l'extension qui colore ce langage (`text.html.blade`). */
  textmate?: string;
  /** Configuration de langage VS Code (commentaires, paires de caractères), chemin dans le paquet. */
  configuration?: string;
}
/** Thème d'icônes de fichiers au format VS Code ; `id` : `ext:<extension>/<thème>`. */
export interface IconThemeContribution {
  id: string;
  label: string;
  path: string;
}
/** Grammaire TextMate au format JSON ; `injectTo` : portées dans lesquelles elle s'injecte. */
export interface GrammarContribution {
  language?: string;
  scopeName: string;
  path: string;
  injectTo: string[];
}
export interface ServerContribution {
  name: string;
  commands: string[];
  args: string[];
  /** Extension de fichier → identifiant de langage LSP. */
  languages: Record<string, string>;
  install: string;
}

/** Contrôle d'un paramètre, comme dans l'écran Paramètres. */
export type ExtensionSettingControl =
  | { type: "boolean" }
  | { type: "number"; min: number; max: number; step?: number | "any" }
  | { type: "enum"; options: { value: string | number; label: string }[] }
  | { type: "string" }
  | { type: "json" };

/** Paramètre apporté par une extension Atlas (`contributes.configuration`, format VS Code). */
export interface ExtensionSetting {
  key: string;
  /** Identifiant de l'extension. */
  extension: string;
  /** Titre de la section (`configuration.title`), ou nom de l'extension. */
  section: string;
  label: string;
  description: string;
  control: ExtensionSettingControl;
  default: unknown;
  order: number;
}

export interface CommandContribution {
  command: string;
  title: string;
}

/** Quand charger le composant d'une extension (ses commandes le chargent toujours). */
export type ActivationEvent = { kind: "startup" } | { kind: "language"; id: string } | { kind: "workspaceContains"; name: string };

/** Langages (`*` : tous) pour lesquels le composant fournit chaque fonction (`language-provider`). */
export interface LanguageFeatures {
  completion: string[];
  hover: string[];
  codeActions: string[];
  formatting: string[];
}

export type LanguageFeature = keyof LanguageFeatures;

/** Vue en arbre d'une extension, affichée dans la barre latérale « Vues des extensions ». */
export interface ViewContribution {
  id: string;
  name: string;
  /** Groupe déclaré par l'extension (`explorer`…), pour l'ordre d'affichage. */
  container: string;
}

const LANGUAGE_ID = /^(\*|[\w.+#-]+)$/;
const languageList = (v: unknown) => [...new Set(strings(v).filter((l) => LANGUAGE_ID.test(l)))];

/** `contributes.languageFeatures` : `{ completion: ["markdown"], hover: ["*"], … }`. */
export function parseLanguageFeatures(raw: any): LanguageFeatures {
  return {
    completion: languageList(raw?.completion),
    hover: languageList(raw?.hover),
    codeActions: languageList(raw?.codeActions),
    formatting: languageList(raw?.formatting),
  };
}

/** `contributes.views` : `{ explorer: [{ id, name }] }` ; identifiants uniques. */
export function parseViews(raw: unknown): ViewContribution[] {
  const out: ViewContribution[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [container, list] of Object.entries(raw as Record<string, unknown>)) {
    for (const v of arr(list)) {
      const id = str(v?.id);
      const name = str(v?.name);
      if (/^[A-Za-z][\w-]*(\.[\w-]+)+$/.test(id) && name && !out.some((o) => o.id === id)) out.push({ id, name, container });
    }
  }
  return out;
}

export interface ContextProviderContribution {
  /** Nom tapé après `@` dans le panneau Claude (`jira` pour `@jira` ou `@jira:PROJ-12`). */
  name: string;
  description: string;
  /** Commande du composant appelée avec le texte qui suit `@nom:` (chaîne JSON). */
  command: string;
  /** Indication de l'argument attendu (`clé du ticket`) : la mention est alors insérée avec `:`. */
  argument?: string;
}

/** Noms déjà pris par les mentions d'Atlas. */
const RESERVED_MENTIONS = new Set(["sélection", "selection", "problèmes", "problemes", "problems", "terminal", "changements", "changes", "diff"]);
export const MAX_CONTEXT_PROVIDERS = 20;

/** `contributes.contextProviders` : `[{ name, description, command, argument? }]`, noms uniques. */
export function parseContextProviders(raw: unknown): ContextProviderContribution[] {
  const out: ContextProviderContribution[] = [];
  for (const p of arr(raw)) {
    const name = str(p?.name).toLowerCase();
    const command = str(p?.command);
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(name) || RESERVED_MENTIONS.has(name) || out.some((o) => o.name === name)) continue;
    if (!/^[A-Za-z][\w-]*(\.[\w-]+)+$/.test(command)) continue;
    const argument = str(p?.argument).trim().slice(0, 60);
    out.push({ name, description: str(p?.description).slice(0, 120) || name, command, ...(argument ? { argument } : {}) });
    if (out.length >= MAX_CONTEXT_PROVIDERS) break;
  }
  return out;
}

/** Au-delà, le contexte d'un fournisseur est tronqué. */
export const MAX_PROVIDED_CHARS = 60_000;

/**
 * Réponse d'un fournisseur de contexte : texte, `{ title?, body, lang? }`, ou `null` (rien à joindre).
 * `undefined` pour une réponse d'une autre forme.
 */
export function providedContext(value: unknown, mention: string, extension: string): { title: string; body: string; lang?: string } | null | undefined {
  if (value === null) return null;
  const obj = typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  const body = typeof value === "string" ? value : typeof obj?.body === "string" ? obj.body : undefined;
  if (body === undefined) return undefined;
  if (!body.trim()) return null;
  const title = typeof obj?.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 200) : `Contexte ${mention}`;
  const lang = typeof obj?.lang === "string" && /^[\w+#.-]{1,20}$/.test(obj.lang) ? obj.lang : undefined;
  const text = body.length > MAX_PROVIDED_CHARS ? `${body.slice(0, MAX_PROVIDED_CHARS)}\n… (tronqué)` : body;
  return { title: `${title}, fourni par ${extension} :`, body: text, ...(lang ? { lang } : {}) };
}

export interface AgentCheckContribution {
  id: string;
  title: string;
  /** Commande du composant appelée avec `{ "files": [chemins relatifs] }`. */
  command: string;
}

export const MAX_AGENT_CHECKS = 10;
const COMMAND_ID = /^[A-Za-z][\w-]*(\.[\w-]+)+$/;

/** `contributes.agentChecks` : `[{ id, title, command }]`, identifiants uniques. */
export function parseAgentChecks(raw: unknown): AgentCheckContribution[] {
  const out: AgentCheckContribution[] = [];
  for (const c of arr(raw)) {
    const id = str(c?.id);
    const title = str(c?.title).trim().slice(0, 80);
    const command = str(c?.command);
    if (!COMMAND_ID.test(id) || !title || !COMMAND_ID.test(command) || out.some((o) => o.id === id)) continue;
    out.push({ id, title, command });
    if (out.length >= MAX_AGENT_CHECKS) break;
  }
  return out;
}

export type FindingSeverity = "error" | "warning" | "info";
export interface CheckFinding {
  /** Chemin relatif au projet, parmi les fichiers vérifiés. */
  path: string;
  /** Ligne, à partir de 0 comme dans le reste de l'API. */
  line?: number;
  severity: FindingSeverity;
  message: string;
}

export const MAX_FINDINGS = 200;

/**
 * Réponse d'une vérification : `[{ path, line?, severity?, message }]`. Les constats sur d'autres
 * fichiers que ceux vérifiés sont écartés. `null` pour une réponse d'une autre forme.
 */
export function parseFindings(value: unknown, files: readonly string[]): CheckFinding[] | null {
  if (!Array.isArray(value)) return null;
  const allowed = new Set(files);
  const out: CheckFinding[] = [];
  for (const f of value) {
    const path = str(f?.path).replace(/\\/g, "/");
    const message = str(f?.message).trim().slice(0, 500);
    if (!allowed.has(path) || !message) continue;
    const severity: FindingSeverity = f?.severity === "error" || f?.severity === "info" ? f.severity : "warning";
    const line = Number.isInteger(f?.line) && f.line >= 0 ? (f.line as number) : undefined;
    out.push({ path, ...(line !== undefined ? { line } : {}), severity, message });
    if (out.length >= MAX_FINDINGS) break;
  }
  return out;
}

/** Demande de correction préparée pour Claude à partir des constats des vérifications. */
export function checksPrompt(results: { title: string; findings: CheckFinding[] }[]): string {
  const lines: string[] = [];
  for (const r of results) {
    for (const f of r.findings) {
      const level = f.severity === "error" ? "erreur" : f.severity === "warning" ? "avertissement" : "info";
      lines.push(`- ${f.path}${f.line !== undefined ? `:${f.line + 1}` : ""} [${r.title}, ${level}] ${f.message}`);
    }
  }
  if (!lines.length) return "";
  return `Les vérifications des extensions signalent ces points dans tes modifications :\n${lines.join("\n")}\nCorrige-les, ou explique pourquoi ils n'en sont pas.`;
}

export type BuiltinClaudeAction = "explain" | "tests";

export interface ClaudeActionContribution {
  /** Libellé du code lens ; celui de l'action d'Atlas remplacée s'il manque. */
  title: string;
  /** Message pour Claude ; `{code}`, `{name}`, `{kind}`, `{file}`, `{lines}`, `{language}` y sont remplacés. */
  prompt: string;
  /** Langages visés (vide : tous). */
  languages: string[];
  /** Fichiers ou dossiers à la racine du projet qui signalent le framework (un suffit ; vide : tous les projets). */
  workspaceContains: string[];
  /** Action d'Atlas remplacée pour ces langages et projets. */
  replaces?: BuiltinClaudeAction;
}

export const MAX_CLAUDE_ACTIONS = 10;
const BUILTIN_TITLES: Record<BuiltinClaudeAction, string> = { explain: "Expliquer", tests: "Écrire les tests" };

/** `contributes.claudeActions` : actions Claude du code lens, déclaratives (sans composant). */
export function parseClaudeActions(raw: unknown): ClaudeActionContribution[] {
  const out: ClaudeActionContribution[] = [];
  for (const a of arr(raw)) {
    const replaces = a?.replaces === "explain" || a?.replaces === "tests" ? (a.replaces as BuiltinClaudeAction) : undefined;
    const title = (str(a?.title).trim() || (replaces ? BUILTIN_TITLES[replaces] : "")).slice(0, 40);
    const prompt = str(a?.prompt).trim();
    if (!title || !prompt || prompt.length > 4000) continue;
    const workspaceContains = strings(a?.workspaceContains).filter((n) => n && !/[\\/*?[]/.test(n));
    out.push({ title, prompt, languages: languageList(a?.languages), workspaceContains, ...(replaces ? { replaces } : {}) });
    if (out.length >= MAX_CLAUDE_ACTIONS) break;
  }
  return out;
}

/** L'action vaut-elle pour ce langage et ce projet (noms à la racine) ? */
export function claudeActionApplies(a: Pick<ClaudeActionContribution, "languages" | "workspaceContains">, language: string | undefined, rootNames: readonly string[]): boolean {
  if (a.languages.length && !(language && a.languages.includes(language))) return false;
  if (!a.workspaceContains.length) return true;
  const names = new Set(rootNames.map((n) => n.toLowerCase()));
  return a.workspaceContains.some((n) => names.has(n.toLowerCase()));
}

/** Message d'une action d'extension pour un symbole ; le code est ajouté à la fin sans `{code}`. */
export function fillClaudePrompt(
  prompt: string,
  c: { rel: string; name: string; kind: string; startLine: number; endLine: number },
  language: string | undefined,
  code: string,
): string {
  const values: Record<string, string> = {
    name: c.name,
    kind: c.kind || "symbole",
    file: c.rel,
    lines: c.startLine === c.endLine ? `${c.startLine}` : `${c.startLine}-${c.endLine}`,
    language: language ?? "",
    code,
  };
  const filled = prompt.replace(/\{(name|kind|file|lines|language|code)\}/g, (_, k: string) => values[k]);
  return prompt.includes("{code}") ? filled : `${filled}\n\n${code}`;
}

/** Applique des modifications (positions LSP, UTF-16) à un texte, de la fin vers le début. */
export function applyTextEdits(text: string, edits: { range: { start: { line: number; character: number }; end: { line: number; character: number } }; newText: string }[]): string {
  const lines = text.split("\n");
  const offset = (p: { line: number; character: number }) => {
    if (p.line >= lines.length) return text.length;
    let at = 0;
    for (let i = 0; i < p.line; i++) at += lines[i].length + 1;
    return at + Math.min(p.character, lines[p.line].length);
  };
  const ordered = edits.map((e) => ({ from: offset(e.range.start), to: offset(e.range.end), text: e.newText })).sort((a, b) => b.from - a.from);
  let out = text;
  for (const e of ordered) out = out.slice(0, e.from) + e.text + out.slice(Math.max(e.from, e.to));
  return out;
}

/** Le composant fournit-il `feature` pour `language` ? */
export const providesFeature = (m: Pick<ExtensionManifest, "languageFeatures">, feature: LanguageFeature, language: string) =>
  m.languageFeatures[feature].some((l) => l === "*" || l === language);

export interface ExtensionManifest {
  id: string;
  kind: PackageKind;
  name: string;
  publisher: string;
  displayName: string;
  version: string;
  description: string;
  /** Version d'Atlas requise (`>=0.5.0`), si le manifeste en donne une. */
  engine?: string;
  themes: ThemeContribution[];
  snippets: SnippetContribution[];
  languages: LanguageContribution[];
  servers: ServerContribution[];
  grammars: GrammarContribution[];
  iconThemes: IconThemeContribution[];
  settings: ExtensionSetting[];
  /** Composant WebAssembly de l'extension (`main`), exécuté par `atlas-ext-host`. */
  main?: string;
  /** Commandes de la palette, exécutées par le composant. */
  commands: CommandContribution[];
  activationEvents: ActivationEvent[];
  /** Langages dont le composant relève les problèmes (`contributes.diagnostics`, `*` : tous). */
  diagnostics: string[];
  /** Fonctions de langage du composant (`contributes.languageFeatures`) : langages par fonction. */
  languageFeatures: LanguageFeatures;
  /** Vues en arbre remplies par le composant (`contributes.views`, format VS Code). */
  views: ViewContribution[];
  /** Mentions `@` du panneau Claude remplies par le composant (`contributes.contextProviders`). */
  contextProviders: ContextProviderContribution[];
  /** Vérifications du lot de modifications de Claude (`contributes.agentChecks`). */
  agentChecks: AgentCheckContribution[];
  /** Actions Claude du code lens (`contributes.claudeActions`), sans composant. */
  claudeActions: ClaudeActionContribution[];
  /** Plugin Claude Code du paquet (`contributes.claude.plugin`) : dossier relatif. */
  claudePlugin?: string;
  /** Droits demandés (`workspace:read`, `net:api.github.com`…), accordés à l'installation. */
  permissions: string[];
  /** Contributions du paquet qu'Atlas ne sait pas encore utiliser (commandes, code…). */
  unsupported: string[];
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === "string");

/** Chemin relatif au dossier de l'extension, refusé s'il en sort (`..`, chemin absolu). */
export function safeRelative(path: unknown): string | null {
  if (typeof path !== "string" || !path) return null;
  const clean = path.replace(/\\/g, "/").replace(/^\.\//, "");
  if (clean.startsWith("/") || /^[a-z]:/i.test(clean) || clean.split("/").includes("..")) return null;
  return clean;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Contributions VS Code qui demandent du code ou un moteur absent d'Atlas. */
const VSCODE_UNSUPPORTED: Record<string, string> = {
  commands: "commandes",
  debuggers: "débogueurs",
  views: "vues",
  viewsContainers: "panneaux",
  menus: "menus",
  keybindings: "raccourcis",
  configuration: "paramètres",
  productIconThemes: "thèmes d'icônes",
};

/** Normalise le manifeste `raw` d'une extension installée sous l'identifiant `id`. */
export function parseManifest(id: string, kind: PackageKind, raw: unknown): ExtensionManifest {
  const m = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const c = (m.contributes && typeof m.contributes === "object" ? m.contributes : {}) as Record<string, any>;
  const unsupported: string[] = [];

  const themes: ThemeContribution[] = [];
  for (const t of arr(c.themes)) {
    const path = safeRelative(t?.path);
    const label = str(t?.label) || str(t?.id);
    if (!path || !label) continue;
    // vs, hc-light : clairs ; vs-dark, hc-black : sombres. Un thème Atlas dit `dark`.
    const dark = typeof t.dark === "boolean" ? t.dark : !["vs", "hc-light"].includes(str(t.uiTheme, "vs-dark"));
    themes.push({ id: `ext:${id}/${slug(str(t.id) || label)}`, label, dark, path });
  }

  const snippets: SnippetContribution[] = [];
  for (const s of arr(c.snippets)) {
    const path = safeRelative(s?.path);
    const language = str(s?.language);
    if (path && language) snippets.push({ language, path });
  }

  const languages: LanguageContribution[] = [];
  for (const l of arr(c.languages)) {
    const lid = str(l?.id);
    // Les doubles extensions (`blade.php`) priment sur le langage intégré de la dernière (`php`).
    const exts = strings(l?.extensions)
      .map((e) => e.replace(/^\./, "").toLowerCase())
      .filter((e) => /^[a-z0-9_+-]+(\.[a-z0-9_+-]+)*$/.test(e));
    if (!lid || !exts.length) continue;
    const grammar = str(l.grammar).replace(/^\./, "").toLowerCase() || undefined;
    languages.push({ id: lid, extensions: exts, name: strings(l.aliases)[0] ?? lid, grammar, configuration: safeRelative(l.configuration) || undefined });
  }

  const servers: ServerContribution[] = [];
  for (const s of arr(c.languageServers)) {
    const name = str(s?.name);
    const commands = typeof s?.command === "string" ? [s.command] : strings(s?.commands);
    const langs = s?.languages && typeof s.languages === "object" ? s.languages : {};
    const map: Record<string, string> = {};
    for (const [ext, lang] of Object.entries(langs)) if (typeof lang === "string") map[ext.replace(/^\./, "").toLowerCase()] = lang;
    if (!name || !commands.length || !Object.keys(map).length) continue;
    servers.push({ name, commands, args: strings(s.args), languages: map, install: str(s.install, `fourni par l'extension ${id}`) });
  }

  const iconThemes: IconThemeContribution[] = [];
  for (const t of arr(c.iconThemes)) {
    const path = safeRelative(t?.path);
    const label = str(t?.label) || str(t?.id);
    if (path && label) iconThemes.push({ id: `ext:${id}/${slug(str(t.id) || label)}`, label, path });
  }

  const grammars: GrammarContribution[] = [];
  for (const g of arr(c.grammars)) {
    const path = safeRelative(g?.path);
    const scopeName = str(g?.scopeName);
    if (!path || !scopeName) continue;
    // Atlas lit les grammaires JSON ; les anciennes, en plist XML, sont signalées.
    if (!/\.json$/i.test(path)) {
      unsupported.push("grammaires au format plist");
      continue;
    }
    grammars.push({ language: str(g.language) || undefined, scopeName, path, injectTo: strings(g.injectTo) });
  }
  for (const l of languages) l.textmate = grammars.find((g) => g.language === l.id)?.scopeName;

  // Sans leur code, les paramètres d'une extension VS Code n'auraient aucun effet : signalés plus bas.
  const display = str(m.displayName) || str(m.name, id);
  const settings = kind === "atlas" ? parseConfiguration(id, display, c.configuration) : [];

  // Code : un composant WebAssembly, et les commandes qu'il exécute (sans composant, aucune).
  const mainPath = kind === "atlas" ? safeRelative(m.main) : null;
  const main = mainPath?.endsWith(".wasm") ? mainPath : undefined;
  if (kind === "atlas" && m.main !== undefined && !main) unsupported.push("code de l'extension (composant .wasm attendu)");
  const commands: CommandContribution[] = [];
  if (main) {
    const seen = new Set<string>();
    for (const cmd of arr(c.commands)) {
      const command = str(cmd?.command);
      const title = str(cmd?.title);
      if (!/^[A-Za-z][\w-]*(\.[\w-]+)+$/.test(command) || !title || seen.has(command)) continue;
      seen.add(command);
      const category = str(cmd?.category);
      commands.push({ command, title: category ? `${category} : ${title}` : title });
    }
  }

  const activationEvents = main ? parseActivationEvents(m.activationEvents) : [];
  const diagnostics = main ? languageList(c.diagnostics) : [];
  const languageFeatures = parseLanguageFeatures(main ? c.languageFeatures : undefined);
  const views = main ? parseViews(c.views) : [];
  const contextProviders = main ? parseContextProviders(c.contextProviders) : [];
  const agentChecks = main ? parseAgentChecks(c.agentChecks) : [];
  const claudeActions = kind === "atlas" ? parseClaudeActions(c.claudeActions) : [];
  // Plugin Claude Code (commandes, agents, compétences, serveurs MCP, hooks) : droit `claude` implicite.
  const claudePlugin = kind === "atlas" ? safeRelative(c.claude?.plugin)?.replace(/\/+$/, "") || undefined : undefined;
  const asked = main || claudePlugin ? strings(m.permissions) : [];
  const permissions = asked.filter((p) => PERMISSION.test(p));
  if (asked.length > permissions.length) unsupported.push("droits inconnus");
  if (claudePlugin) permissions.push("claude");
  // Outils MCP du plugin que Claude appelle sans demander : un droit chacun, redemandé s'il change.
  if (claudePlugin) for (const t of strings(c.claude?.allowedTools).filter((t) => CLAUDE_TOOL.test(t)).slice(0, 20)) permissions.push(`claude-tool:${t}`);

  if (kind === "vsix") {
    for (const [key, label] of Object.entries(VSCODE_UNSUPPORTED)) if (arr(c[key]).length || (c[key] && !Array.isArray(c[key]) && Object.keys(c[key]).length)) unsupported.push(label);
    if (m.main || m.browser) unsupported.push("code de l'extension");
  }

  return {
    id,
    kind,
    name: str(m.name, id),
    publisher: str(m.publisher),
    displayName: str(m.displayName) || str(m.name, id),
    version: str(m.version, "0.0.0"),
    description: str(m.description),
    engine: kind === "atlas" ? str(m.engines?.atlas) || undefined : undefined,
    themes,
    snippets,
    languages,
    servers,
    grammars,
    iconThemes,
    settings,
    main,
    commands,
    activationEvents,
    diagnostics,
    languageFeatures,
    views,
    contextProviders,
    agentChecks,
    claudeActions,
    claudePlugin,
    permissions: [...new Set(permissions.map((p) => p.toLowerCase()))],
    unsupported: [...new Set(unsupported)],
  };
}

const parts = (v: string) => v.split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);

/** `version` satisfait-elle `range` ? Formes reconnues : `>=x.y.z`, `^x.y.z`, `x.y.z`, `*`. */
export function satisfies(version: string, range: string | undefined): boolean {
  if (!range || range.trim() === "*") return true;
  const r = range.trim();
  const [a, b] = [parts(version), parts(r.replace(/^[>=^~\s]+/, ""))];
  const cmp = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  if (r.startsWith(">=")) return cmp >= 0;
  if (r.startsWith("^")) return cmp >= 0 && (b[0] > 0 ? a[0] === b[0] : a[1] === b[1]);
  return cmp === 0;
}

// ── Thèmes VS Code ──────────────────────────────────────────────────────────

export interface VsTheme {
  colors?: Record<string, string>;
  tokenColors?: Array<{ scope?: string | string[]; settings?: { foreground?: string } }>;
  include?: string;
  type?: string;
}

/** Thème `child` posé sur le thème qu'il inclut (`include`). */
export function mergeVsThemes(parent: VsTheme, child: VsTheme): VsTheme {
  return {
    ...parent,
    ...child,
    colors: { ...parent.colors, ...child.colors },
    tokenColors: [...arr(parent.tokenColors), ...arr(child.tokenColors)],
  };
}

/** Portées TextMate cherchées pour chaque couleur de syntaxe d'Atlas, de la plus précise à la plus générale. */
const SCOPES: Record<keyof ColorTheme["syntax"], string[]> = {
  keyword: ["keyword.control", "keyword", "storage.modifier", "storage"],
  string: ["string.quoted", "string"],
  number: ["constant.numeric"],
  comment: ["comment.line", "comment"],
  func: ["entity.name.function", "support.function", "meta.function-call"],
  variable: ["variable.other", "variable"],
  type: ["entity.name.type", "entity.name.class", "support.type", "support.class", "storage.type"],
  property: ["variable.other.property", "support.type.property-name", "meta.object-literal.key", "variable.other.object.property"],
  operator: ["keyword.operator"],
  constant: ["constant.language", "support.constant", "constant"],
  tag: ["entity.name.tag"],
  attribute: ["entity.other.attribute-name"],
  regexp: ["string.regexp"],
  heading: ["markup.heading", "entity.name.section"],
  link: ["markup.underline.link", "string.other.link"],
  invalid: ["invalid.illegal", "invalid"],
  meta: ["meta.annotation", "meta.decorator", "punctuation.definition.comment", "comment"],
};

/** Couleur de la règle la plus précise qui couvre `scope` (`keyword` couvre `keyword.control`). */
export function scopeColor(theme: VsTheme, scope: string): string | undefined {
  let best: { len: number; color: string } | undefined;
  for (const rule of arr(theme.tokenColors)) {
    const color = rule?.settings?.foreground;
    if (typeof color !== "string") continue;
    const scopes = typeof rule.scope === "string" ? rule.scope.split(",") : strings(rule.scope);
    for (const raw of scopes) {
      const s = raw.trim();
      // Sélecteurs descendants (`meta.tag string`) : on ne garde que le dernier élément.
      const last = s.split(/\s+/).pop() ?? "";
      if (!last || (scope !== last && !scope.startsWith(last + "."))) continue;
      // À précision égale, la règle la plus tardive l'emporte, comme dans VS Code ;
      // un sélecteur descendant ne remplace pas une règle simple de même précision.
      const len = last.length - (s.includes(" ") ? 0.5 : 0);
      if (!best || len >= best.len) best = { len, color };
    }
  }
  return best?.color;
}

/** Convertit un thème de couleurs VS Code en thème Atlas, à partir du thème intégré `base` pour les manques. */
/** Couleur `#rgb`, `#rrggbb` ou `#rrggbbaa` en composantes 0–255 et opacité 0–1 (null : autre format). */
export function parseHex(color: string): { r: number; g: number; b: number; a: number } | null {
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length <= 4) h = [...h].map((x) => x + x).join("");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
}

/** Rapport de contraste WCAG entre deux couleurs opaques (1 à 21 ; 1 si illisibles). */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return 1;
  const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
    const ch = (v: number) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const [hi, lo] = [lum(ca), lum(cb)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function vsThemeToAtlas(theme: VsTheme, contribution: Pick<ThemeContribution, "id" | "label" | "dark">, base: ColorTheme): ColorTheme {
  const c = theme.colors ?? {};
  const pick = (...keys: string[]) => keys.map((k) => c[k]).find((v) => typeof v === "string" && v.length > 0);
  const bg = pick("editor.background") ?? base.ui.bg;
  /**
   * Couleur de texte ou d'accent : la première, parmi `keys`, presque opaque et assez contrastée
   * sur le fond (beaucoup de thèmes donnent `focusBorder` transparent, illisible comme accent).
   */
  const readable = (min: number, fallback: string, ...keys: string[]) => {
    const ok = (v: string) => {
      const p = parseHex(v);
      return !!p && p.a >= 0.9 && contrastRatio(v.slice(0, 7), bg.slice(0, 7)) >= min;
    };
    return keys.map((k) => c[k]).find((v): v is string => typeof v === "string" && ok(v)) ?? (ok(fallback) ? fallback : (pick(...keys) ?? fallback));
  };
  const syntax = { ...base.syntax };
  for (const key of Object.keys(SCOPES) as (keyof ColorTheme["syntax"])[]) {
    const color = SCOPES[key].map((s) => scopeColor(theme, s)).find(Boolean);
    if (color) syntax[key] = color;
  }
  const editorFg = pick("editor.foreground", "foreground");
  if (editorFg && !SCOPES.variable.some((s) => scopeColor(theme, s))) syntax.variable = editorFg;
  return {
    id: contribution.id,
    name: contribution.label,
    dark: contribution.dark,
    ui: {
      bg,
      bgAlt: pick("sideBar.background", "activityBar.background", "panel.background") ?? base.ui.bgAlt,
      bgHover: pick("list.hoverBackground", "editor.lineHighlightBackground") ?? base.ui.bgHover,
      border: pick("panel.border", "sideBar.border", "editorGroup.border", "contrastBorder") ?? base.ui.border,
      fg: readable(4.5, base.ui.fg, "sideBar.foreground", "foreground", "editor.foreground"),
      fgStrong: readable(4.5, base.ui.fgStrong, "editor.foreground", "foreground"),
      accent: readable(3, base.ui.accent, "focusBorder", "button.background", "activityBarBadge.background", "textLink.foreground"),
      ok: pick("gitDecoration.addedResourceForeground", "terminal.ansiGreen") ?? base.ui.ok,
      err: pick("errorForeground", "editorError.foreground", "terminal.ansiRed") ?? base.ui.err,
      warn: pick("editorWarning.foreground", "terminal.ansiYellow") ?? base.ui.warn,
    },
    editor: {
      selection: pick("editor.selectionBackground") ?? base.editor.selection,
      activeLine: pick("editor.lineHighlightBackground") ?? base.editor.activeLine,
      cursor: pick("editorCursor.foreground") ?? base.editor.cursor,
    },
    syntax,
  };
}

/** Thème au format Atlas (`ui`, `editor`, `syntax`), complété par `base`. */
export function atlasTheme(raw: Record<string, any>, contribution: Pick<ThemeContribution, "id" | "label" | "dark">, base: ColorTheme): ColorTheme {
  const part = <T extends object>(v: unknown, fallback: T): T => {
    const out = { ...fallback } as Record<string, string>;
    if (v && typeof v === "object") for (const [k, color] of Object.entries(v)) if (k in out && typeof color === "string") out[k] = color;
    return out as T;
  };
  return {
    id: contribution.id,
    name: contribution.label,
    dark: contribution.dark,
    ui: part(raw.ui, base.ui),
    editor: part(raw.editor, base.editor),
    syntax: part(raw.syntax, base.syntax),
  };
}

/** Le fichier de thème est-il au format Atlas plutôt que VS Code ? */
export const isAtlasTheme = (raw: unknown): raw is Record<string, any> =>
  !!raw && typeof raw === "object" && ("syntax" in raw || "ui" in raw) && !("tokenColors" in raw);

// ── Recommandations du projet ───────────────────────────────────────────────

/** Identifiants `éditeur.nom` de `recommendations` (`.atlas/extensions.json`, `.vscode/extensions.json`). */
export function parseRecommendations(raw: unknown): string[] {
  const list = raw && typeof raw === "object" ? (raw as Record<string, unknown>).recommendations : undefined;
  return [...new Set(strings(list).map((id) => id.trim().toLowerCase()))].filter((id) => /^[a-z0-9_-]+\.[a-z0-9_.-]+$/.test(id) && !id.includes(".."));
}

/** Extension correspondant à un filtre de la vue (nom, identifiant, description, éditeur). */
export function matchesFilter(e: Pick<ExtensionManifest, "id" | "displayName" | "description" | "publisher">, filter: string): boolean {
  const q = filter.trim().toLowerCase();
  if (!q) return true;
  return [e.id, e.displayName, e.description, e.publisher].some((s) => s.toLowerCase().includes(q));
}

/** Portées TextMate → étiquettes de coloration CodeMirror (`nom.modificateur`), de la plus précise à la plus large. */
const SCOPE_TAGS: Array<[string, string]> = [
  ["comment", "comment"],
  ["punctuation.definition.comment", "comment"],
  ["string.regexp", "regexp"],
  ["constant.character.escape", "escape"],
  ["punctuation.definition.string", "string"],
  ["string", "string"],
  ["constant.numeric", "number"],
  ["constant.language.boolean", "bool"],
  ["constant.language.null", "null"],
  ["constant.language", "atom"],
  ["constant", "variableName.constant"],
  ["keyword.control", "controlKeyword"],
  ["keyword.operator", "operator"],
  ["storage.modifier", "modifier"],
  ["keyword", "keyword"],
  ["storage", "keyword"],
  ["entity.name.function", "variableName.function"],
  ["support.function", "variableName.function.standard"],
  ["entity.name.type", "typeName"],
  ["entity.name.class", "className"],
  ["entity.other.inherited-class", "className"],
  ["support.class", "className"],
  ["support.type.property-name", "propertyName"],
  ["support.type", "typeName"],
  ["entity.name.tag", "tagName"],
  ["entity.other.attribute-name", "attributeName"],
  ["entity.name.namespace", "namespace"],
  ["entity.name.section", "heading"],
  ["entity.name", "variableName.definition"],
  ["variable.language", "variableName.special"],
  ["variable.other.property", "propertyName"],
  ["variable.other.object.property", "propertyName"],
  ["variable.other.constant", "variableName.constant"],
  ["variable", "variableName"],
  ["support.constant", "atom"],
  ["support.variable", "variableName.standard"],
  ["markup.heading", "heading"],
  ["markup.bold", "strong"],
  ["markup.italic", "emphasis"],
  ["markup.underline.link", "link"],
  ["markup.inline.raw", "monospace"],
  ["markup.raw", "monospace"],
  ["markup.quote", "quote"],
  ["markup.inserted", "inserted"],
  ["markup.deleted", "deleted"],
  ["invalid", "invalid"],
  ["punctuation.definition.tag", "angleBracket"],
  ["punctuation.section", "bracket"],
  ["meta.brace", "bracket"],
  ["punctuation", "punctuation"],
];

const inScope = (scope: string, prefix: string) => scope === prefix || scope.startsWith(prefix + ".");

/** Étiquette de coloration d'un jeton TextMate dont `scopes` va de la portée la plus large à la plus précise. */
export function scopeToTag(scopes: readonly string[]): string | null {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const hit = SCOPE_TAGS.find(([prefix]) => inScope(scopes[i], prefix));
    if (hit) return hit[1];
  }
  return null;
}

/** Portées d'autres grammaires incluses par `grammar` (`source.css`, `text.html.basic#tags`). */
export function includedScopes(grammar: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        if (k === "include" && typeof x === "string" && !/^[#$]/.test(x)) found.add(x.split("#")[0]);
        else walk(x);
      }
  };
  walk(grammar);
  found.delete("");
  return [...found];
}

/** Données de langage CodeMirror tirées d'une configuration de langage VS Code. */
export interface LanguageData {
  commentTokens?: { line?: string; block?: { open: string; close: string } };
  closeBrackets?: { brackets: string[] };
}

export function languageData(config: unknown): LanguageData {
  const c = (config && typeof config === "object" ? config : {}) as Record<string, any>;
  const data: LanguageData = {};
  const line = typeof c.comments?.lineComment === "string" ? c.comments.lineComment : str(c.comments?.lineComment?.comment);
  const block = c.comments?.blockComment;
  const comments: LanguageData["commentTokens"] = {};
  if (line) comments.line = line;
  if (Array.isArray(block) && typeof block[0] === "string" && typeof block[1] === "string") comments.block = { open: block[0], close: block[1] };
  if (comments.line || comments.block) data.commentTokens = comments;
  // CodeMirror ne ferme automatiquement que des caractères seuls.
  const opens = arr(c.autoClosingPairs)
    .map((p: any) => (Array.isArray(p) ? p[0] : p?.open))
    .filter((o: unknown): o is string => typeof o === "string" && o.length === 1);
  if (opens.length) data.closeBrackets = { brackets: [...new Set(opens)] };
  return data;
}

/** `rel` lu depuis le fichier `from` (chemins du paquet) ; `null` s'il sort du paquet. */
export function resolveRelative(from: string, rel: string): string | null {
  const out = from.split("/").slice(0, -1);
  for (const part of rel.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.length ? out.join("/") : null;
}

interface IconMap {
  file?: string;
  folder?: string;
  folderExpanded?: string;
  fileExtensions: Record<string, string>;
  fileNames: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
  languageIds: Record<string, string>;
}
/** Thème d'icônes lu : définitions (identifiant → image SVG dans le paquet) et correspondances. */
export interface IconTheme {
  icons: Record<string, string>;
  base: IconMap;
  light?: IconMap;
}

const lowerKeys = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (typeof x === "string") out[k.toLowerCase()] = x;
  return out;
};
const iconMap = (m: any): IconMap => ({
  file: str(m?.file) || undefined,
  folder: str(m?.folder) || undefined,
  folderExpanded: str(m?.folderExpanded) || undefined,
  fileExtensions: lowerKeys(m?.fileExtensions),
  fileNames: lowerKeys(m?.fileNames),
  folderNames: lowerKeys(m?.folderNames),
  folderNamesExpanded: lowerKeys(m?.folderNamesExpanded),
  languageIds: lowerKeys(m?.languageIds),
});

/** Lit le thème d'icônes `raw`, situé à `path` dans le paquet. Seules les images SVG sont retenues. */
export function parseIconTheme(raw: unknown, path: string): IconTheme {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const icons: Record<string, string> = {};
  for (const [id, def] of Object.entries(r.iconDefinitions ?? {})) {
    const p = str((def as any)?.iconPath);
    const at = p && /\.svg$/i.test(p) ? resolveRelative(path, p) : null;
    if (at) icons[id] = at;
  }
  return { icons, base: iconMap(r), light: r.light ? iconMap(r.light) : undefined };
}

const PERMISSION = /^(workspace:(read|write)|net:[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+|process:[\w.+-]+|secrets|terminal|claude)$/;
/** `serveur` (tous ses outils) ou `serveur__outil`, d'un serveur MCP du plugin de l'extension. */
const CLAUDE_TOOL = /^[A-Za-z0-9-]+(_[A-Za-z0-9-]+)*(__[A-Za-z0-9-]+(_[A-Za-z0-9-]+)*)?$/;

/** Nom d'un outil MCP de plugin dans Claude Code : `mcp__plugin_<plugin>_<serveur>__<outil>`. */
const mcpName = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").toLowerCase();

/** L'outil `tool` est-il, d'après les droits `claude-tool:…` accordés, appelable sans demander ? */
export function pluginToolAllowed(tool: string, plugin: string, entries: readonly string[]): boolean {
  const name = tool.toLowerCase();
  const prefix = `mcp__plugin_${mcpName(plugin)}_`;
  if (!name.startsWith(prefix)) return false;
  return entries.some((e) => {
    const entry = e.toLowerCase();
    return entry.includes("__") ? name === prefix + entry : name.startsWith(`${prefix}${entry}__`);
  });
}

/** `onStartupFinished` (ou `*`), `onLanguage:<id>`, `workspaceContains:<nom>` ; `onCommand` est implicite. */
export function parseActivationEvents(raw: unknown): ActivationEvent[] {
  const out: ActivationEvent[] = [];
  for (const e of strings(raw)) {
    const colon = e.indexOf(":");
    const kind = colon < 0 ? e : e.slice(0, colon);
    const arg = colon < 0 ? "" : e.slice(colon + 1);
    if (e === "*" || e === "onStartupFinished") out.push({ kind: "startup" });
    else if (kind === "onLanguage" && /^[\w.+-]+$/.test(arg)) out.push({ kind: "language", id: arg });
    else if (kind === "workspaceContains") {
      // Cherché à la racine du projet : `**/pom.xml` vaut `pom.xml`.
      const name = arg.replace(/^\*\*\//, "");
      if (name && !/[\\/*?[]/.test(name)) out.push({ kind: "workspaceContains", name });
    }
  }
  return out;
}

/** Libellé d'un droit, pour la demande d'autorisation. */
export function describePermission(p: string): string {
  if (p.startsWith("claude-tool:")) {
    const t = p.slice("claude-tool:".length);
    const [server, tool] = t.split("__");
    return tool ? `laisser Claude appeler sans demander l'outil « ${tool} » du serveur MCP « ${server} »` : `laisser Claude appeler sans demander les outils du serveur MCP « ${server} »`;
  }
  if (p === "workspace:read") return "lire les fichiers du projet";
  if (p === "workspace:write") return "modifier les fichiers du projet";
  if (p === "secrets") return "conserver des secrets (jetons)";
  if (p === "terminal") return "lancer des commandes dans un terminal";
  if (p === "claude") return "ajouter des commandes, agents, compétences, serveurs MCP ou hooks à Claude Code";
  if (p.startsWith("net:")) return `joindre ${p.slice(4)}`;
  if (p.startsWith("process:")) return `lancer le programme ${p.slice(8)}`;
  return p;
}

/** Accès d'une extension au réseau, à un programme ou à ses secrets, accordé ou refusé. */
export interface AccessEntry {
  time: number;
  extension: string;
  kind: "net" | "process" | "secrets" | "terminal";
  target: string;
  allowed: boolean;
}

/** Taille du journal des accès (les plus anciens sortent). */
export const ACCESS_LOG_SIZE = 200;

/** Journal avec `entry` en tête, borné à `ACCESS_LOG_SIZE`. */
export const withAccess = (log: AccessEntry[], entry: AccessEntry): AccessEntry[] => [entry, ...log].slice(0, ACCESS_LOG_SIZE);

/** Ligne du journal : « refusé · réseau · https://… ». */
export function describeAccess(e: AccessEntry): string {
  const kind = { net: "réseau", process: "programme", secrets: "secret", terminal: "terminal" }[e.kind] ?? e.kind;
  return `${e.allowed ? "" : "refusé · "}${kind} · ${e.target}`;
}

/** Mesures d'une extension avec code depuis le lancement de l'hôte (profileur). */
export interface ExtensionProfile {
  extension: string;
  loaded: boolean;
  loads: number;
  compileMs: number;
  activateMs: number;
  memory: number;
  peakMemory: number;
  calls: number;
  codeMs: number;
  apiMs: number;
  stops: number;
  slow: number;
  slowest: Array<{ label: string; codeMs: number; apiMs: number }>;
}

const mb = (bytes: number) => `${(bytes / (1 << 20)).toFixed(1).replace(".", ",")} Mo`;
const duration = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1).replace(".", ",")} s` : `${ms} ms`);

/** Ligne du profil (`label` : mémoire et appels ; `detail` : temps, appel le plus lent, arrêts). */
export function describeProfile(p: ExtensionProfile, name: string): { label: string; detail: string } {
  const memory = p.loaded ? `${mb(p.memory)} (max ${mb(p.peakMemory)})` : `déchargée (max ${mb(p.peakMemory)})`;
  const label = `${name} · ${memory} · ${p.calls} appel${p.calls > 1 ? "s" : ""}`;
  const parts = [`démarrage ${duration(p.activateMs)} (+ composant ${duration(p.compileMs)})`, `code ${duration(p.codeMs)}`, `API ${duration(p.apiMs)}`];
  const top = p.slowest[0];
  if (top) parts.push(`le plus lent : ${top.label} ${duration(top.codeMs)}`);
  if (p.slow) parts.push(`${p.slow} appel${p.slow > 1 ? "s" : ""} lent${p.slow > 1 ? "s" : ""}`);
  if (p.stops) parts.push(`${p.stops} arrêt${p.stops > 1 ? "s" : ""}`);
  return { label, detail: parts.join(" · ") };
}

/** Ordre du profil : les plus coûteuses d'abord (arrêts et appels lents, puis temps de code). */
export const sortProfiles = (list: ExtensionProfile[]): ExtensionProfile[] =>
  [...list].sort((a, b) => b.stops + b.slow - (a.stops + a.slow) || b.codeMs - a.codeMs);

/** Droits demandés et pas encore accordés. */
export const missingPermissions = (requested: string[], granted: string[] | undefined): string[] =>
  granted ? requested.filter((p) => !granted.includes(p)) : requested;

/** L'extension doit-elle être chargée, vu le projet (`rootNames` : noms à sa racine) et le fichier ouvert ? */
export function shouldActivate(events: ActivationEvent[], ctx: { rootNames?: string[]; language?: string }): boolean {
  return events.some(
    (e) =>
      e.kind === "startup" ||
      (e.kind === "language" && !!ctx.language && e.id.toLowerCase() === ctx.language.toLowerCase()) ||
      (e.kind === "workspaceContains" && !!ctx.rootNames?.some((n) => n.toLowerCase() === e.name.toLowerCase())),
  );
}

/** Identifiant de langage VS Code du fichier : langages des extensions (`extensions` : extension → id), puis courants. */
export function languageIdOf(path: string, extensions: Record<string, string> = {}): string | undefined {
  const name = path.replace(/^.*[\\/]/, "").toLowerCase();
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : name;
  return extensions[ext] ?? LANGUAGE_IDS[ext];
}

/** Identifiants de langage VS Code des extensions de fichier courantes (certains thèmes s'en servent). */
const LANGUAGE_IDS: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescriptreact", js: "javascript", mjs: "javascript", cjs: "javascript",
  jsx: "javascriptreact", json: "json", jsonc: "jsonc", md: "markdown", py: "python", java: "java", php: "php", html: "html", htm: "html",
  css: "css", scss: "scss", sass: "sass", less: "less", rs: "rust", go: "go", c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp",
  cs: "csharp", rb: "ruby", sh: "shellscript", bash: "shellscript", ps1: "powershell", yml: "yaml", yaml: "yaml", xml: "xml", sql: "sql",
  kt: "kotlin", kts: "kotlin", swift: "swift", dart: "dart", vue: "vue", lua: "lua", r: "r", bat: "bat", cmd: "bat", ini: "ini",
  toml: "toml", txt: "plaintext", groovy: "groovy", gradle: "groovy", scala: "scala", properties: "properties", svelte: "svelte",
  dockerfile: "dockerfile", makefile: "makefile",
};

/**
 * Image (chemin dans le paquet) d'un fichier ou dossier `name` : nom exact, puis extensions de la plus longue
 * à la plus courte, puis langage, puis icône par défaut. `languages` : extensions des langages des extensions.
 */
export function iconFor(theme: IconTheme, name: string, o: { dir?: boolean; open?: boolean; light?: boolean; languages?: Record<string, string> } = {}): string | undefined {
  const maps = o.light && theme.light ? [theme.light, theme.base] : [theme.base];
  const lower = name.toLowerCase();
  const pick = (f: (m: IconMap) => string | undefined) => {
    for (const m of maps) {
      const id = f(m);
      if (id && theme.icons[id]) return theme.icons[id];
    }
    return undefined;
  };
  if (o.dir)
    return o.open
      ? pick((m) => m.folderNamesExpanded[lower]) ?? pick((m) => m.folderExpanded) ?? pick((m) => m.folderNames[lower]) ?? pick((m) => m.folder)
      : pick((m) => m.folderNames[lower]) ?? pick((m) => m.folder);
  const named = pick((m) => m.fileNames[lower]);
  if (named) return named;
  const parts = lower.split(".");
  for (let i = 1; i < parts.length; i++) {
    const ext = parts.slice(i).join(".");
    const hit = pick((m) => m.fileExtensions[ext]);
    if (hit) return hit;
  }
  const ext = parts.length > 1 ? parts[parts.length - 1] : lower;
  const dotted = Object.keys(o.languages ?? {}).find((e) => e.includes(".") && lower.endsWith("." + e));
  const language = (dotted && o.languages?.[dotted]) || o.languages?.[ext] || LANGUAGE_IDS[ext];
  return (language && pick((m) => m.languageIds[language.toLowerCase()])) || pick((m) => m.file);
}

/** Choix propres à un projet : extensions activées ou désactivées là seulement. */
export interface ProjectChoice {
  enabled?: string[];
  disabled?: string[];
}
export type Activation = "enabled" | "disabled" | "projectEnabled" | "projectDisabled";

/** Clé d'un projet dans `extensions.projects` : séparateurs `/`, sans `/` final, sans casse sous Windows. */
export function projectKey(dir: string): string {
  const p = dir.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-z]:\//i.test(p) ? p.toLowerCase() : p;
}

/** État d'une extension : le choix du projet prime sur le choix global. */
export function activation(id: string, globalDisabled: readonly string[], project?: ProjectChoice): Activation {
  if (project?.disabled?.includes(id)) return "projectDisabled";
  if (project?.enabled?.includes(id)) return "projectEnabled";
  return globalDisabled.includes(id) ? "disabled" : "enabled";
}

/** Copie de `choices` où le projet `key` active (`enabled`), désactive ou suit le choix global (`null`) `id`. */
export function withProjectChoice(choices: Record<string, ProjectChoice>, key: string, id: string, choice: "enabled" | "disabled" | null): Record<string, ProjectChoice> {
  const current = choices[key] ?? {};
  const next: ProjectChoice = {
    enabled: (current.enabled ?? []).filter((x) => x !== id),
    disabled: (current.disabled ?? []).filter((x) => x !== id),
  };
  if (choice) next[choice]!.push(id);
  const out = { ...choices };
  if (!next.enabled!.length) delete next.enabled;
  if (!next.disabled!.length) delete next.disabled;
  if (next.enabled || next.disabled) out[key] = next;
  else delete out[key];
  return out;
}

/** Extension trouvée sur Open VSX. */
export interface RemoteExtension {
  id: string;
  displayName: string;
  description: string;
  version: string;
  publisher: string;
  downloads: number;
  verified: boolean;
}

/** Résultats d'une recherche Open VSX ; les entrées dépréciées ou à l'identifiant douteux sont écartées. */
export function parseOpenVsxSearch(raw: unknown): { total: number; items: RemoteExtension[] } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  if (typeof r.error === "string") throw new Error(r.error);
  const part = /^[A-Za-z0-9_-]+$/;
  const items: RemoteExtension[] = [];
  for (const e of arr(r.extensions)) {
    const publisher = str(e?.namespace);
    const name = str(e?.name);
    if (!part.test(publisher) || !part.test(name) || e.deprecated === true) continue;
    items.push({
      id: `${publisher}.${name}`,
      displayName: str(e.displayName) || name,
      description: str(e.description),
      version: str(e.version),
      publisher,
      downloads: typeof e.downloadCount === "number" ? e.downloadCount : 0,
      verified: e.verified === true,
    });
  }
  return { total: typeof r.totalSize === "number" ? r.totalSize : items.length, items };
}

/** Fiche d'une extension d'Open VSX, lue avant de l'installer. */
export interface OpenVsxDetails {
  id: string;
  displayName: string;
  description: string;
  version: string;
  publisher: string;
  verified: boolean;
  license: string;
  downloads: number;
  /** Note moyenne (sur 5) et nombre d'avis, si l'extension en a. */
  rating?: number;
  reviews: number;
  repository: string;
  homepage: string;
  categories: string[];
  /** Date de publication de la dernière version (ISO 8601). */
  published: string;
  /** Versions publiées, de la plus récente à la plus ancienne (20 au plus). */
  versions: string[];
  /** Icône servie par Open VSX (HTTPS), lue par Atlas. */
  icon?: string;
  readme: string;
  /** Le paquet tel qu'Atlas l'installerait : contributions utilisables et ignorées ; null si son
   * `package.json` est illisible. */
  manifest: ExtensionManifest | null;
}

const https = (v: unknown) => (typeof v === "string" && /^https:\/\//i.test(v) ? v : "");

export function parseOpenVsxDetails(id: string, raw: unknown): OpenVsxDetails {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const m = (r.meta && typeof r.meta === "object" ? r.meta : {}) as Record<string, any>;
  if (typeof m.error === "string") throw new Error(m.error);
  const versions = Object.keys(m.allVersions && typeof m.allVersions === "object" ? m.allVersions : {})
    .filter((v) => /^\d+\.\d+/.test(v))
    .sort((a, b) => compareVersions(b, a))
    .slice(0, 20);
  return {
    id,
    displayName: str(m.displayName) || str(m.name, id),
    description: str(m.description),
    version: str(m.version),
    publisher: str(m.namespaceDisplayName) || str(m.namespace),
    verified: m.verified === true,
    license: str(m.license),
    downloads: typeof m.downloadCount === "number" ? m.downloadCount : 0,
    rating: typeof m.averageRating === "number" ? m.averageRating : undefined,
    reviews: typeof m.reviewCount === "number" ? m.reviewCount : 0,
    repository: https(m.repository?.replace?.(/\.git$/, "")),
    homepage: https(m.homepage),
    categories: strings(m.categories).slice(0, 10),
    published: str(m.timestamp),
    versions,
    icon: str(m.files?.icon).startsWith("https://open-vsx.org/") ? m.files.icon : undefined,
    readme: str(r.readme),
    manifest: r.manifest && typeof r.manifest === "object" ? parseManifest(id, "vsix", r.manifest) : null,
  };
}

// ── Index Git des extensions Atlas ──────────────────────────────────────────

/** Version publiée dans l'index ; Atlas relit l'URL (HTTPS) et la somme SHA-256 à l'installation. */
export interface IndexVersion {
  version: string;
  /** Versions d'Atlas visées (`engines.atlas` du manifeste). */
  engine?: string;
}

/** Extension de l'index `atlas-extensions`. */
/** Ce que le plugin Claude Code d'une extension du catalogue apporte (relevé par l'index). */
export interface ClaudeInventory {
  mcpServers: string[];
  skills: string[];
  commands: string[];
  agents: string[];
}

export function parseClaudeInventory(raw: unknown): ClaudeInventory | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const names = (v: unknown) => strings(v).filter((s) => /^[\w.:-]{1,80}$/.test(s)).slice(0, 50);
  const inv = { mcpServers: names(r.mcpServers), skills: names(r.skills), commands: names(r.commands), agents: names(r.agents) };
  return Object.values(inv).some((v) => v.length) ? inv : undefined;
}

/** « MCP : docs · compétences : a, b · commandes : /x · agents : y ». */
export function claudeSummary(inv: ClaudeInventory): string {
  return [
    inv.mcpServers.length ? `MCP : ${inv.mcpServers.join(", ")}` : "",
    inv.skills.length ? `compétences : ${inv.skills.join(", ")}` : "",
    inv.commands.length ? `commandes : ${inv.commands.map((c) => "/" + c).join(", ")}` : "",
    inv.agents.length ? `agents : ${inv.agents.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export interface IndexExtension {
  id: string;
  displayName: string;
  description: string;
  publisher: string;
  categories: string[];
  repository?: string;
  /** Serveurs MCP, compétences, commandes et agents apportés à Claude Code. */
  claude?: ClaudeInventory;
  /** De la plus récente à la plus ancienne. */
  versions: IndexVersion[];
}

/**
 * La mise à jour de `ext` peut-elle se faire sans demander ? Non si l'extension lance des serveurs
 * de langage (programmes autorisés à chaque installation), ni si la nouvelle version demande un droit
 * pas encore accordé. `next` : fiche du catalogue de la nouvelle version ; null pour Open VSX, dont
 * les extensions VS Code n'ont ni code ni droits.
 */
export function autoUpdatable(ext: ExtensionManifest, granted: string[] | undefined, next: { permissions: string[]; contributes: string[]; main: boolean } | null): boolean {
  if (ext.servers.length) return false;
  if (!next) return ext.kind === "vsix" && !ext.main && !ext.claudePlugin && !ext.permissions.length;
  if (next.contributes.includes("languageServers")) return false;
  if (!next.main && !next.permissions.length) return true;
  return missingPermissions(next.permissions, granted ?? []).length === 0 && (granted !== undefined || !next.main);
}

// ── Catégories de la vue Extensions ─────────────────────────────────────────

/** Catégories du filtre : d'après ce qu'une extension apporte, et non ce qu'elle déclare. */
export type ExtCategory = "themes" | "languages" | "snippets" | "claude" | "code";
export const EXT_CATEGORIES: ReadonlyArray<{ id: ExtCategory; label: string; openVsx: string | null }> = [
  { id: "themes", label: "Thèmes", openVsx: "Themes" },
  { id: "languages", label: "Langages", openVsx: "Programming Languages" },
  { id: "snippets", label: "Snippets", openVsx: "Snippets" },
  { id: "claude", label: "Claude", openVsx: null },
  // Code exécuté par Atlas (WebAssembly) : les extensions VS Code n'en ont jamais.
  { id: "code", label: "Commandes", openVsx: null },
];

/** Catégories d'une extension installée, d'après son manifeste. */
export function manifestCategories(m: ExtensionManifest): ExtCategory[] {
  const out: ExtCategory[] = [];
  if (m.themes.length || m.iconThemes.length) out.push("themes");
  const f = m.languageFeatures;
  if (m.languages.length || m.grammars.length || m.servers.length || f.completion.length || f.hover.length || f.codeActions.length || f.formatting.length) out.push("languages");
  if (m.snippets.length) out.push("snippets");
  if (m.claudePlugin || m.contextProviders.length || m.agentChecks.length || m.claudeActions.length) out.push("claude");
  if (m.main) out.push("code");
  return out;
}

const CATEGORY_WORDS: Array<[ExtCategory, RegExp]> = [
  ["themes", /th[eè]me/i],
  ["languages", /lang/i],
  ["snippets", /snippet/i],
  ["claude", /claude|mcp|\bai\b|\bia\b/i],
];

/** Catégories d'une extension du catalogue : ses catégories libres et son inventaire Claude. */
export function indexCategories(e: IndexExtension): ExtCategory[] {
  const out = new Set<ExtCategory>();
  for (const c of e.categories) for (const [id, re] of CATEGORY_WORDS) if (re.test(c)) out.add(id);
  if (e.claude) out.add("claude");
  return [...out];
}

/** `a` est-elle plus récente que `b` (> 0), égale (0) ou plus ancienne (< 0) ? */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const VERSION = /^\d+\.\d+\.\d+([-+][\w.-]+)?$/;

/** Extensions de l'index ; les entrées mal formées ou en double sont écartées. */
export function parseExtensionIndex(raw: unknown): IndexExtension[] {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const seen = new Set<string>();
  const out: IndexExtension[] = [];
  for (const e of arr(r.extensions)) {
    const id = str(e?.id).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/.test(id) || seen.has(id)) continue;
    const versions = arr(e.versions)
      .filter((v) => VERSION.test(str(v?.version)) && str(v?.url) !== "" && /^[0-9a-f]{64}$/i.test(str(v?.sha256)) && str(v?.signature) !== "")
      .map((v) => ({ version: str(v.version), engine: str(v.engine) || undefined }))
      .sort((a, b) => compareVersions(b.version, a.version));
    if (!versions.length) continue;
    seen.add(id);
    const repository = str(e.repository);
    out.push({
      id,
      displayName: str(e.displayName).slice(0, 80) || id,
      description: str(e.description).slice(0, 300),
      publisher: id.split(".")[0],
      categories: strings(e.categories).slice(0, 5),
      repository: /^https:\/\//.test(repository) ? repository : undefined,
      claude: parseClaudeInventory(e.claude),
      versions,
    });
  }
  return out;
}

/** Extensions installées depuis Open VSX dont `latest` (dernière version publiée, par id) est plus récente. */
export function openVsxPending<T extends { id: string; version: string; source?: string }>(list: T[], latest: Record<string, string | null | undefined>): Array<{ ext: T; version: string }> {
  return list.flatMap((ext) => {
    const version = latest[ext.id];
    return ext.source === "open-vsx" && version && VERSION.test(version) && compareVersions(version, ext.version) > 0 ? [{ ext, version }] : [];
  });
}

/** Fiche détaillée d'une extension du catalogue (`details/<id>.json` de l'index). */
export interface IndexDetails {
  readme: string;
  /** Droits demandés par la version la plus récente, connus d'Atlas. */
  permissions: string[];
  contributes: string[];
  main: boolean;
  license: string;
  screenshots: string[];
  /** Points d'attention relevés par l'analyse automatique de l'index (droits étendus, scripts…). */
  warnings: string[];
}

export function parseIndexDetails(raw: unknown): IndexDetails {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const contributes = strings(r.contributes).slice(0, 40);
  const permissions = strings(r.permissions).filter((p) => PERMISSION.test(p));
  if (contributes.includes("claude") && !permissions.includes("claude")) permissions.push("claude");
  return {
    readme: str(r.readme).slice(0, 50000),
    permissions,
    contributes,
    main: r.main === true,
    license: str(r.license).slice(0, 60),
    screenshots: strings(r.screenshots).filter((u) => /^https:\/\/\S+$/.test(u)).slice(0, 5),
    warnings: strings(r.warnings)
      .slice(0, 20)
      .map((w) => w.slice(0, 300)),
  };
}

/** Extension (ou versions) retirée de l'index. */
export interface BlockedExtension {
  id: string;
  /** Versions visées ; toutes s'il manque. */
  versions?: string[];
  reason: string;
}

/** Liste de blocage de l'index. */
export function parseBlocklist(raw: unknown): BlockedExtension[] {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  return arr(r.blocklist)
    .filter((b) => str(b?.id) !== "")
    .map((b) => ({ id: str(b.id).toLowerCase(), versions: Array.isArray(b.versions) ? strings(b.versions) : undefined, reason: str(b.reason) || "retirée" }));
}

/** Raison du blocage de `id` `version`, s'il y en a un. */
export function blockReason(list: readonly BlockedExtension[], id: string, version: string): string | undefined {
  return list.find((b) => b.id === id.toLowerCase() && (!b.versions || b.versions.includes(version)))?.reason;
}

/** Version la plus récente compatible avec Atlas `app`. */
export function latestCompatible(ext: IndexExtension, app: string): IndexVersion | undefined {
  return ext.versions.find((v) => satisfies(app, v.engine));
}

/** Mise à jour proposée pour la version installée `current`, s'il y en a une compatible. */
export function indexUpdate(ext: IndexExtension, current: string, app: string): IndexVersion | undefined {
  const latest = latestCompatible(ext, app);
  return latest && compareVersions(latest.version, current) > 0 ? latest : undefined;
}

// ── Paramètres des extensions ───────────────────────────────────────────────

const MAX_NUMBER = Number.MAX_SAFE_INTEGER;
const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** `server.maxProblems` → « Server › Max problems » : clé sans l'espace de noms de l'extension. */
export function settingLabel(key: string): string {
  const segments = key.split(".");
  return (segments.length > 1 ? segments.slice(1) : segments)
    .map((seg) => {
      const words = seg.replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
      return words.charAt(0).toUpperCase() + words.slice(1);
    })
    .join(" › ");
}

/** Markdown simple ramené à du texte : liens, code, gras. */
const plain = (md: string) =>
  md
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .trim();

/** Paramètres d'un manifeste : `configuration` est un objet `{ title, properties }` ou une liste de tels objets. */
export function parseConfiguration(extension: string, displayName: string, raw: unknown): ExtensionSetting[] {
  const out: ExtensionSetting[] = [];
  const blocks = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const block of blocks) {
    if (!isPlainObject(block) || !isPlainObject(block.properties)) continue;
    const section = str(block.title) || displayName;
    for (const [key, p] of Object.entries(block.properties)) {
      if (!isPlainObject(p) || !/^[A-Za-z][\w-]*(\.[A-Za-z0-9_-]+)+$/.test(key)) continue;
      if (p.deprecationMessage || p.markdownDeprecationMessage) continue;
      const control = settingControl(p);
      if (!control) continue;
      const setting: ExtensionSetting = {
        key,
        extension,
        section,
        label: settingLabel(key),
        description: plain(str(p.markdownDescription) || str(p.description)),
        control,
        default: undefined,
        order: typeof p.order === "number" ? p.order : out.length + 1000,
      };
      setting.default = checkSettingValue({ ...setting, default: fallbackValue(control) }, p.default);
      out.push(setting);
    }
  }
  return out.sort((a, b) => a.order - b.order);
}

function settingControl(p: Record<string, unknown>): ExtensionSettingControl | null {
  const types = (Array.isArray(p.type) ? p.type : [p.type]).filter((t) => t !== "null");
  const type = types.length === 1 ? types[0] : types.length ? "json" : undefined;
  if (Array.isArray(p.enum)) {
    const labels = strings(p.enumItemLabels);
    const options = p.enum
      .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
      .map((value, i) => ({ value, label: labels[i] || String(value) }));
    if (options.length) return { type: "enum", options };
  }
  if (type === "boolean") return { type: "boolean" };
  if (type === "string") return { type: "string" };
  if (type === "number" || type === "integer") {
    const min = typeof p.minimum === "number" ? p.minimum : -MAX_NUMBER;
    const max = typeof p.maximum === "number" ? p.maximum : MAX_NUMBER;
    return { type: "number", min, max, step: type === "integer" ? 1 : "any" };
  }
  if (type === "array" || type === "object" || type === "json") return { type: "json" };
  return null;
}

function fallbackValue(control: ExtensionSettingControl): unknown {
  switch (control.type) {
    case "boolean":
      return false;
    case "string":
      return "";
    case "enum":
      return control.options[0].value;
    case "number":
      return Math.min(Math.max(0, control.min), control.max);
    case "json":
      return null;
  }
}

/** `value` si elle convient au paramètre (nombre ramené dans ses bornes), sinon sa valeur par défaut. */
export function checkSettingValue(setting: Pick<ExtensionSetting, "control" | "default">, value: unknown): unknown {
  const c = setting.control;
  switch (c.type) {
    case "boolean":
      return typeof value === "boolean" ? value : setting.default;
    case "string":
      return typeof value === "string" ? value : setting.default;
    case "enum":
      return c.options.some((o) => o.value === value) ? value : setting.default;
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return setting.default;
      const n = c.step === 1 ? Math.round(value) : value;
      return Math.min(Math.max(n, c.min), c.max);
    }
    case "json":
      return value !== undefined && (Array.isArray(value) || isPlainObject(value)) ? value : setting.default;
  }
}

/** `{ "a.b.c": 1 }` → `{ a: { b: { c: 1 } } }`, forme attendue par les serveurs de langage. */
export function nestSettings(values: Record<string, unknown>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const path = key.split(".");
    let node = root;
    let ok = true;
    for (const seg of path.slice(0, -1)) {
      if (node[seg] === undefined) node[seg] = {};
      if (!isPlainObject(node[seg])) {
        ok = false;
        break;
      }
      node = node[seg] as Record<string, unknown>;
    }
    if (ok && node[path[path.length - 1]] === undefined) node[path[path.length - 1]] = value;
  }
  return root;
}

/** Réponse à un élément de `workspace/configuration` : la section demandée (`a.b`), ou tout si aucune. */
export function configurationSection(nested: Record<string, unknown>, section: unknown): unknown {
  if (typeof section !== "string" || !section) return nested;
  let node: unknown = nested;
  for (const seg of section.split(".")) {
    if (!isPlainObject(node) || !(seg in node)) return null;
    node = node[seg];
  }
  return node;
}

/** L'extension relève-t-elle les problèmes des fichiers du langage `language` ? */
export const diagnosesLanguage = (languages: string[], language: string | undefined) => !!language && languages.some((l) => l === "*" || l === language);

/** Chemin relatif au projet (séparateurs `/`), ou null hors du projet. */
export function projectRelative(root: string | null | undefined, path: string): string | null {
  if (!root) return null;
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const r = norm(root);
  const p = norm(path);
  const windows = /^[a-z]:/i.test(r);
  const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!same(p.slice(0, r.length), r) || p[r.length] !== "/") return null;
  const rel = p.slice(r.length + 1);
  return rel && !rel.split("/").includes("..") ? rel : null;
}

/** Contenu d'un plugin Claude Code d'extension (`extension_claude_plugin`). */
export interface ClaudePluginInventory {
  name: string;
  description: string;
  commands: string[];
  agents: string[];
  skills: string[];
  mcpServers: { name: string; target: string }[];
  hooks: string[];
  /** Exécutables (`bin/`), serveurs de langage, moniteurs. */
  programs: string[];
  dir: string;
}

/** Ce que le plugin ajoute à Claude Code, une ligne par catégorie. */
export function claudePluginLines(p: ClaudePluginInventory): string[] {
  const list = (items: string[], max = 8) => (items.length > max ? `${items.slice(0, max).join(", ")}…` : items.join(", "));
  const line = (items: string[], one: string, many: string) => (items.length ? [`• ${items.length > 1 ? many : one} : ${list(items)}`] : []);
  return [
    ...line(p.commands.map((c) => `/${p.name}:${c}`), "commande", "commandes"),
    ...line(p.agents, "agent", "agents"),
    ...line(p.skills, "compétence", "compétences"),
    ...line(p.mcpServers.map((s) => `${s.name} (${s.target})`), "serveur MCP", "serveurs MCP"),
    ...line(p.hooks, "hook", "hooks"),
    ...line(p.programs, "programme", "programmes"),
  ];
}

/** Le plugin lance-t-il des programmes sur la machine (serveurs MCP en local, hooks) ? */
export const claudePluginRunsPrograms = (p: ClaudePluginInventory): boolean =>
  p.hooks.length > 0 || p.programs.length > 0 || p.mcpServers.some((s) => !/^https?:\/\//.test(s.target));

/**
 * Texte de l'accord demandé avant de charger une extension avec code ou avec un plugin Claude Code.
 * `warning` : le plugin lance des programmes sur la machine, hors du bac à sable.
 */
export function consentMessage(
  ext: Pick<ExtensionManifest, "displayName" | "version" | "main" | "permissions">,
  plugin?: ClaudePluginInventory,
): { message: string; warning: boolean } {
  const out = [`${ext.displayName} ${ext.version}`, ""];
  const others = ext.permissions.filter((p) => p !== "claude" && !p.startsWith("claude-tool:"));
  const tools = ext.permissions.filter((p) => p.startsWith("claude-tool:"));
  if (ext.main) {
    if (others.length) out.push("Exécute du code isolé (WebAssembly) et demande à :", ...others.map((p) => `• ${describePermission(p)}`));
    else out.push("Exécute du code isolé (WebAssembly), sans accès à vos fichiers, au réseau ni aux programmes.");
    out.push("");
  }
  const warning = !!plugin && claudePluginRunsPrograms(plugin);
  if (plugin) {
    const lines = claudePluginLines(plugin);
    out.push(`Ajoute à Claude Code (plugin « ${plugin.name} », à la prochaine conversation) :`, ...(lines.length ? lines : ["• aucun élément reconnu"]));
    if (tools.length) out.push("Et demande à :", ...tools.map((p) => `• ${describePermission(p)}`));
    if (warning) out.push("", "Ses serveurs MCP locaux, hooks et programmes s'exécutent sur votre machine, avec vos droits, hors du bac à sable des extensions.");
    out.push("");
  }
  out.push("Droits révocables dans Paramètres › Extensions.");
  return { message: out.join("\n"), warning };
}
