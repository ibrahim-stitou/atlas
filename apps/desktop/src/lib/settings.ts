// Paramètres utilisateur : un fichier settings.json (avec commentaires) dans le dossier
// de configuration du système, ouvrable dans l'éditeur et appliqué à l'enregistrement.
import { isAssignable, normalizeKeys } from "./keybindingsLogic";
import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { fs, type AuthProvider } from "./ipc";
import { findTheme, ICON_THEMES, type IconThemeId, isThemeId, SYSTEM_THEME } from "./themes";

export type PermissionModeSetting = "default" | "acceptEdits" | "plan";

export interface Settings {
  "editor.fontSize": number;
  /** Police de l'éditeur ; vide = police par défaut d'Atlas. */
  "editor.fontFamily": string;
  /** Hauteur de ligne, multiple de la taille du texte. */
  "editor.lineHeight": number;
  "editor.fontLigatures": boolean;
  "workbench.density": "normal" | "compact";
  "window.titleBarStyle": "custom" | "native";
  /** Éléments masqués de la barre d'état (identifiants de STATUS_ITEMS). */
  "workbench.statusBar.hidden": string[];
  /** Extensions installées mais désactivées (identifiants `éditeur.nom`). */
  "extensions.disabled": string[];
  /** Par projet (`projectKey`) : extensions activées ou désactivées là seulement. */
  "extensions.projects": Record<string, { enabled?: string[]; disabled?: string[] }>;
  /** Droits accordés aux extensions avec code, par identifiant. */
  "extensions.granted": Record<string, string[]>;
  /** Nouvelles versions installées sans demander, quand elles ne demandent rien de nouveau. */
  "extensions.autoUpdate": boolean;
  "editor.tabSize": number;
  "editor.wordWrap": boolean;
  "editor.lineNumbers": boolean;
  "editor.highlightActiveLine": boolean;
  "editor.renderWhitespace": boolean;
  "editor.guides.indentation": boolean;
  "editor.bracketPairColorization": boolean;
  "editor.stickyScroll": boolean;
  "editor.minimap": boolean;
  "editor.spellCheck": boolean;
  "editor.spellCheckLanguages": "fr,en" | "fr" | "en";
  "editor.autoClosingBrackets": boolean;
  "editor.bracketMatching": boolean;
  "editor.folding": boolean;
  "editor.cursorBlinking": boolean;
  /** Suggestions affichées pendant la frappe (sinon Ctrl+Espace). */
  "editor.suggestOnType": boolean;
  "editor.formatOnSave": boolean;
  /** Types inférés et noms de paramètres affichés dans le code (serveur de langage). */
  "editor.inlayHints": boolean;
  /** Couleurs fournies par le serveur de langage (paramètres, méthodes, classes…). */
  "editor.semanticHighlighting": boolean;
  /** Suggestions de Claude en texte fantôme pendant la saisie (Tab pour accepter). */
  "editor.inlineSuggest": boolean;
  /** Accord donné une fois pour envoyer le code autour du curseur à Claude (suggestions en ligne). */
  "editor.inlineSuggestConsent": boolean;
  "editor.codeLens": boolean;
  /** Pause de frappe avant de demander une suggestion (ms). */
  "editor.inlineSuggestDelay": number;
  "files.autoSave": "off" | "afterDelay" | "onFocusChange";
  "files.autoSaveDelay": number;
  "files.trimTrailingWhitespace": boolean;
  "files.insertFinalNewline": boolean;
  "files.localHistory": boolean;
  "files.localHistoryMax": number;
  "git.inlineBlame": boolean;
  "terminal.fontSize": number;
  "terminal.fontFamily": string;
  "terminal.cursorBlink": boolean;
  "terminal.defaultProfile": string;
  "lsp.enabled": boolean;
  /** Mémoire maximale d'Eclipse JDT LS (option -Xmx de Java), par exemple 2G. */
  "java.jdtls.maxHeap": string;
  /** Chemin de phpDebug.js (extension PHP Debug) ; vide = recherche dans les extensions de VS Code. */
  "debug.php.adapterPath": string;
  /** Chemin de src/dapDebugServer.js (js-debug) ; vide = ~/.atlas/adapters/js-debug. */
  "debug.node.adapterPath": string;
  /** Chemin de adapter/codelldb (CodeLLDB) ; vide = recherche dans les extensions de VS Code. */
  "debug.rust.adapterPath": string;
  /** Identifiant d'un thème de themes.ts, ou "system". */
  /** Langue de l'interface (i18n.ts). */
  "workbench.language": "fr" | "en";
  "workbench.colorTheme": string;
  "workbench.preferredDarkTheme": string;
  "workbench.preferredLightTheme": string;
  "workbench.iconTheme": IconThemeId;
  /** Zoom de toute l'interface (1 = 100 %). */
  "window.zoom": number;
  /** Chercher une nouvelle version au démarrage (téléchargée en arrière-plan). */
  "update.checkOnStartup": boolean;
  "update.channel": "stable" | "preview";
  /** Modèle de Claude Code (alias ou identifiant) ; vide = celui choisi dans Claude Code. */
  "claude.model": string;
  "claude.effort": "" | "low" | "medium" | "high" | "xhigh" | "max";
  /** Mode d'autorisation proposé pour une nouvelle conversation. */
  "claude.permissionMode": PermissionModeSetting;
  /** Modèle des suggestions en ligne : rapide de préférence. */
  "claude.completionModel": string;
  /** Méthode de connexion de Claude Code (les secrets vont dans le coffre du système). */
  "claude.provider": AuthProvider;
  /** Région AWS (Bedrock) ou Google Cloud (Vertex). */
  "claude.cloudRegion": string;
  "claude.vertexProject": string;
  "claude.foundryResource": string;
  /** Alerte quand le contexte dépasse ce pourcentage (0 = jamais). */
  "claude.contextAlert": number;
  /** Alerte quand le quota de l'abonnement dépasse ce pourcentage (0 = jamais). */
  "claude.quotaAlert": number;
  /** Budget mensuel en dollars pour une clé API (0 = aucun). */
  "claude.monthlyBudget": number;
  /** Serveurs ajoutés ou remplacés par l'utilisateur, par nom. */
  "lsp.servers": Record<string, UserServer>;
  /** Raccourcis choisis par l'utilisateur, par identifiant de commande (« » = retiré). */
  "keyboard.shortcuts": Record<string, string>;
  "workbench.editor.previewTabs": boolean;
  "explorer.compactFolders": boolean;
  "explorer.autoReveal": boolean;
}

export interface UserServer {
  command: string;
  args: string[];
  /** Extensions de fichier sans le point, ex. ["vue"]. */
  extensions: string[];
  languageId?: string;
}

export const DEFAULTS: Settings = {
  "editor.fontSize": 13,
  "editor.fontFamily": "",
  "editor.lineHeight": 1.5,
  "editor.fontLigatures": false,
  "workbench.density": "normal",
  "window.titleBarStyle": "custom",
  "workbench.statusBar.hidden": [],
  "extensions.disabled": [],
  "extensions.projects": {},
  "extensions.granted": {},
  "extensions.autoUpdate": false,
  "editor.tabSize": 2,
  "editor.wordWrap": false,
  "editor.lineNumbers": true,
  "editor.highlightActiveLine": true,
  "editor.renderWhitespace": false,
  "editor.guides.indentation": true,
  "editor.bracketPairColorization": true,
  "editor.stickyScroll": true,
  "editor.minimap": false,
  "editor.spellCheck": true,
  "editor.spellCheckLanguages": "fr,en",
  "editor.autoClosingBrackets": true,
  "editor.bracketMatching": true,
  "editor.folding": true,
  "editor.cursorBlinking": true,
  "editor.suggestOnType": true,
  "editor.formatOnSave": false,
  "editor.inlayHints": true,
  "editor.semanticHighlighting": true,
  "editor.inlineSuggest": true,
  "editor.inlineSuggestConsent": false,
  "editor.codeLens": true,
  "editor.inlineSuggestDelay": 500,
  "files.autoSave": "off",
  "files.autoSaveDelay": 1000,
  "files.trimTrailingWhitespace": false,
  "files.insertFinalNewline": false,
  "files.localHistory": true,
  "files.localHistoryMax": 50,
  "git.inlineBlame": true,
  "terminal.fontSize": 13,
  "terminal.fontFamily": "",
  "terminal.cursorBlink": true,
  "terminal.defaultProfile": "",
  "lsp.enabled": true,
  "java.jdtls.maxHeap": "2G",
  "debug.php.adapterPath": "",
  "debug.node.adapterPath": "",
  "debug.rust.adapterPath": "",
  "workbench.language": "fr",
  "workbench.colorTheme": "dark",
  "workbench.preferredDarkTheme": "dark",
  "workbench.preferredLightTheme": "light",
  "workbench.iconTheme": "colored",
  "window.zoom": 1,
  "update.checkOnStartup": true,
  "update.channel": "stable",
  "claude.model": "",
  "claude.effort": "",
  "claude.permissionMode": "default",
  "claude.completionModel": "haiku",
  "claude.provider": "subscription",
  "claude.cloudRegion": "",
  "claude.vertexProject": "",
  "claude.foundryResource": "",
  "claude.contextAlert": 80,
  "claude.quotaAlert": 90,
  "claude.monthlyBudget": 0,
  "lsp.servers": {},
  "keyboard.shortcuts": {},
  "workbench.editor.previewTabs": true,
  "explorer.compactFolders": true,
  "explorer.autoReveal": true,
};

export const [settings, setSettings] = createStore<Settings>({ ...DEFAULTS });

let path: string | null = null;
export const settingsPath = () => path;

/** JSON avec commentaires (`//`, `/* *\/`) et virgules finales, comme les fichiers de VS Code. */
export function parseJsonc(text: string): unknown {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      // Chaîne : copiée telle quelle, échappements compris.
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** Ne garde que les clés connues, avec le bon type ; le reste revient aux valeurs par défaut. */
function sanitizeServers(raw: unknown): Record<string, UserServer> {
  const out: Record<string, UserServer> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = value as Partial<UserServer> | null;
    if (!v || typeof v.command !== "string" || !v.command.trim() || !Array.isArray(v.extensions)) continue;
    out[name] = {
      command: v.command.trim(),
      args: Array.isArray(v.args) ? v.args.filter((a): a is string => typeof a === "string") : [],
      extensions: v.extensions.filter((e): e is string => typeof e === "string").map((e) => e.replace(/^[.]/, "").toLowerCase()),
      languageId: typeof v.languageId === "string" ? v.languageId : undefined,
    };
  }
  return out;
}

function sanitizeShortcuts(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, keys] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof keys !== "string") continue;
    const k = normalizeKeys(keys);
    if (!keys.trim() || isAssignable(k)) out[id] = keys.trim() ? k : "";
  }
  return out;
}

/** Réglages numériques où 0 veut dire « désactivé ». */
const ZERO_ALLOWED = new Set<keyof Settings>(["claude.contextAlert", "claude.quotaAlert", "claude.monthlyBudget"]);

export function sanitize(raw: unknown): Settings {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Settings = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const value = input[key];
    if (value === undefined || typeof value !== typeof DEFAULTS[key]) continue;
    if (typeof value === "number" && !(Number.isFinite(value) && (value > 0 || (value === 0 && ZERO_ALLOWED.has(key))))) continue;
    (out as unknown as Record<string, unknown>)[key] = value;
  }
  if (!["off", "afterDelay", "onFocusChange"].includes(out["files.autoSave"])) out["files.autoSave"] = "off";
  out["editor.fontSize"] = Math.min(Math.max(out["editor.fontSize"], 8), 40);
  out["terminal.fontSize"] = Math.min(Math.max(out["terminal.fontSize"], 8), 40);
  if (!isThemeId(out["workbench.colorTheme"])) out["workbench.colorTheme"] = DEFAULTS["workbench.colorTheme"];
  // Thèmes préférés du mode système : un vrai thème, du bon mode.
  const preferred = (key: "workbench.preferredDarkTheme" | "workbench.preferredLightTheme", dark: boolean) => {
    const id = out[key];
    if (id === SYSTEM_THEME || !isThemeId(id) || findTheme(id)?.dark === !dark) out[key] = DEFAULTS[key];
  };
  preferred("workbench.preferredDarkTheme", true);
  preferred("workbench.preferredLightTheme", false);
  if (out["workbench.language"] !== "fr" && out["workbench.language"] !== "en") out["workbench.language"] = DEFAULTS["workbench.language"];
  if (!ICON_THEMES.some((t) => t.id === out["workbench.iconTheme"]) && !/^ext:[^/]+\/./.test(String(out["workbench.iconTheme"]))) out["workbench.iconTheme"] = DEFAULTS["workbench.iconTheme"];
  if (!["default", "acceptEdits", "plan"].includes(out["claude.permissionMode"])) out["claude.permissionMode"] = "default";
  if (!["", "low", "medium", "high", "xhigh", "max"].includes(out["claude.effort"])) out["claude.effort"] = "";
  // Passé tel quel à --model : lettres, chiffres, points, tirets et crochets seulement.
  for (const key of ["claude.model", "claude.completionModel"] as const) {
    out[key] = out[key].trim();
    if (!/^[\w.[\]-]*$/.test(out[key])) out[key] = DEFAULTS[key];
  }
  if (!["subscription", "apiKey", "token", "bedrock", "vertex", "foundry"].includes(out["claude.provider"])) out["claude.provider"] = "subscription";
  for (const key of ["claude.cloudRegion", "claude.vertexProject", "claude.foundryResource"] as const) {
    out[key] = typeof out[key] === "string" ? out[key].trim() : "";
    if (!/^[\w.:-]*$/.test(out[key])) out[key] = "";
  }
  out["claude.contextAlert"] = Math.min(Math.max(Math.round(out["claude.contextAlert"]), 0), 99);
  out["claude.quotaAlert"] = Math.min(Math.max(Math.round(out["claude.quotaAlert"]), 0), 100);
  out["claude.monthlyBudget"] = Math.max(out["claude.monthlyBudget"], 0);
  out["editor.inlineSuggestDelay"] = Math.min(Math.max(Math.round(out["editor.inlineSuggestDelay"]), 150), 3000);
  out["editor.lineHeight"] = Math.min(Math.max(out["editor.lineHeight"], 1), 3);
  if (out["workbench.density"] !== "compact") out["workbench.density"] = "normal";
  if (!["fr,en", "fr", "en"].includes(out["editor.spellCheckLanguages"])) out["editor.spellCheckLanguages"] = "fr,en";
  if (out["window.titleBarStyle"] !== "native") out["window.titleBarStyle"] = "custom";
  out["extensions.disabled"] = Array.isArray(out["extensions.disabled"])
    ? out["extensions.disabled"].filter((id): id is string => typeof id === "string")
    : [];
  const projects: Settings["extensions.projects"] = {};
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : undefined);
  const rawProjects = out["extensions.projects"] as unknown;
  if (rawProjects && typeof rawProjects === "object" && !Array.isArray(rawProjects))
    for (const [k, v] of Object.entries(rawProjects)) if (v && typeof v === "object") projects[k] = { enabled: ids((v as any).enabled), disabled: ids((v as any).disabled) };
  out["extensions.projects"] = projects;
  const granted: Settings["extensions.granted"] = {};
  const rawGranted = out["extensions.granted"] as unknown;
  if (rawGranted && typeof rawGranted === "object" && !Array.isArray(rawGranted))
    for (const [k, v] of Object.entries(rawGranted)) {
      const list = ids(v);
      if (list) granted[k] = list;
    }
  out["extensions.granted"] = granted;
  out["workbench.statusBar.hidden"] = Array.isArray(out["workbench.statusBar.hidden"])
    ? out["workbench.statusBar.hidden"].filter((id): id is string => typeof id === "string")
    : [];
  out["files.autoSaveDelay"] = Math.min(Math.max(Math.round(out["files.autoSaveDelay"]), 100), 60_000);
  out["files.localHistoryMax"] = Math.min(Math.max(Math.round(out["files.localHistoryMax"]), 1), 500);
  out["lsp.servers"] = sanitizeServers(input["lsp.servers"]);
  out["keyboard.shortcuts"] = sanitizeShortcuts(input["keyboard.shortcuts"]);
  out["editor.tabSize"] = Math.min(Math.max(Math.round(out["editor.tabSize"]), 1), 16);
  out["window.zoom"] = Math.min(Math.max(out["window.zoom"], ZOOM_STEPS[0]), ZOOM_STEPS[ZOOM_STEPS.length - 1]);
  return out;
}

/** Paliers de zoom de l'interface, comme ceux d'un navigateur. */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** Palier suivant (+1) ou précédent (-1) ; une valeur hors palier va au plus proche dans ce sens. */
export function stepZoom(current: number, direction: 1 | -1): number {
  const eps = 0.001;
  if (direction > 0) return ZOOM_STEPS.find((z) => z > current + eps) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((z) => z < current - eps) ?? ZOOM_STEPS[0];
}

/** Contenu brut de settings.json : les paramètres des extensions, inconnus de `Settings`, y sont lus. */
const [rawSettings, setRawSettings] = createSignal<Record<string, unknown>>({});
export { rawSettings };

/** Écrit une clé qui n'appartient pas à `Settings` (paramètre d'extension). */
export async function updateRawSetting(key: string, value: unknown) {
  if (key in DEFAULTS) throw new Error(`${key} est un paramètre d'Atlas`);
  setRawSettings({ ...rawSettings(), [key]: value });
  if (!path) return;
  await fs.writeFile(path, setJsoncValue(await fs.readFile(path), key, value));
}

/** Charge (ou recharge) le fichier ; renvoie un message d'erreur lisible si le JSON est invalide. */
export async function loadSettings(): Promise<string | null> {
  try {
    path ??= await fs.settingsPath();
    const raw = parseJsonc(await fs.readFile(path));
    setSettings(reconcile(sanitize(raw)));
    setRawSettings(raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {});
    return null;
  } catch (e) {
    return `Paramètres ignorés (${path ?? "settings.json"}) : ${e}`;
  }
}

/** Fin d'une chaîne JSON commençant en `i` (guillemet ouvrant). */
function stringEnd(text: string, i: number): number {
  let j = i + 1;
  while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
  return j + 1;
}

/** Saute espaces et commentaires à partir de `i`. */
function skipBlank(text: string, i: number): number {
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text.startsWith("//", i)) {
      const nl = text.indexOf("\n", i);
      i = nl < 0 ? text.length : nl;
    } else if (text.startsWith("/*", i)) {
      const close = text.indexOf("*/", i + 2);
      i = close < 0 ? text.length : close + 2;
    } else return i;
  }
}

/** Fin de la valeur JSON qui commence en `i` : chaîne, objet ou tableau entier, ou littéral. */
function valueEnd(text: string, i: number): number {
  if (text[i] === '"') return stringEnd(text, i);
  if (text[i] === "{" || text[i] === "[") {
    let depth = 0;
    let j = i;
    while (j < text.length) {
      const c = text[j];
      if (c === '"') {
        j = stringEnd(text, j);
        continue;
      }
      if (text.startsWith("//", j) || text.startsWith("/*", j)) {
        j = skipBlank(text, j);
        continue;
      }
      if (c === "{" || c === "[") depth++;
      else if ((c === "}" || c === "]") && --depth === 0) return j + 1;
      j++;
    }
    return text.length;
  }
  let j = i;
  while (j < text.length && !/[,}\]\r\n]/.test(text[j]) && !text.startsWith("//", j) && !text.startsWith("/*", j)) j++;
  while (j > i && /\s/.test(text[j - 1])) j--;
  return j;
}

/** Clé `key` du premier niveau : début de la clé, début et fin de sa valeur. */
function topLevelEntry(text: string, key: string): { key: number; start: number; end: number } | null {
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (text.startsWith("//", i) || text.startsWith("/*", i)) {
      i = skipBlank(text, i);
      continue;
    }
    if (c === '"') {
      const end = stringEnd(text, i);
      const colon = skipBlank(text, end);
      if (depth === 1 && text[colon] === ":") {
        let name: unknown = null;
        try {
          name = JSON.parse(text.slice(i, end));
        } catch {
          // Clé mal formée : ignorée.
        }
        const start = skipBlank(text, colon + 1);
        if (name === key) return { key: i, start, end: valueEnd(text, start) };
        i = valueEnd(text, start);
        continue;
      }
      i = end;
      continue;
    }
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    i++;
  }
  return null;
}

/** Remplace, ajoute ou retire (`undefined`) la valeur d'une clé de premier niveau, en gardant
 *  commentaires et mise en forme. Les valeurs objets et tableaux sont remplacées entières. */
export function setJsoncValue(text: string, key: string, value: unknown): string {
  const found = topLevelEntry(text, key);
  if (value === undefined) {
    if (!found) return text;
    // Retire la ligne de la clé et sa virgule (la suivante, sinon la précédente).
    let from = found.key;
    let to = found.end;
    const after = skipBlank(text, to);
    if (text[after] === ",") to = after + 1;
    else {
      let before = from - 1;
      while (before >= 0 && /\s/.test(text[before])) before--;
      if (text[before] === ",") from = before;
    }
    while (from > 0 && /[ \t]/.test(text[from - 1])) from--;
    if (text[from - 1] === "\n" && /^[ \t]*\r?\n/.test(text.slice(to))) to += text.slice(to).indexOf("\n") + 1;
    return text.slice(0, from) + text.slice(to);
  }
  const literal = JSON.stringify(value);
  if (found) return text.slice(0, found.start) + literal + text.slice(found.end);
  // Clé absente : ajoutée avant l'accolade fermante.
  const end = text.lastIndexOf("}");
  if (end < 0) return JSON.stringify({ [key]: value }, null, 2) + "\n";
  const before = text.slice(0, end).trimEnd();
  const comma = before.endsWith("{") ? "" : ",";
  return `${before}${comma}\n  "${key}": ${literal}\n${text.slice(end)}`;
}

/** Modifie une clé dans le fichier en gardant ses commentaires et sa mise en forme. */
export async function updateSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  // Un objet (lsp.servers, keyboard.shortcuts) est remplacé, pas fusionné : une clé retirée doit disparaître.
  setSettings(key, (value && typeof value === "object" ? reconcile(value) : value) as never);
  if (!path) return;
  await fs.writeFile(path, setJsoncValue(await fs.readFile(path), key, value));
}
