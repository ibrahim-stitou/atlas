// Extensions installées : lecture au démarrage, enregistrement de leurs contributions (thèmes,
// snippets, langages, serveurs de langage), installation depuis un fichier et gestion.
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { createSignal } from "solid-js";
import { openVsxPending, type IndexDetails, parseIndexDetails, type BlockedExtension, blockReason, parseBlocklist, type IndexExtension, indexUpdate, parseExtensionIndex, type Activation, activation, type ClaudePluginInventory, consentMessage, missingPermissions, atlasTheme, type ExtensionManifest, isAtlasTheme, type LanguageData, languageData, parseOpenVsxSearch, autoUpdatable, type OpenVsxDetails, parseOpenVsxDetails, mergeVsThemes, type PackageKind, parseManifest, parseRecommendations, satisfies, type ThemeContribution, type VsTheme, vsThemeToAtlas, withProjectChoice, projectKey } from "./extensionsLogic";
import { refreshClaudeActionsRoot, setClaudeActions } from "./claudeActions";
import { setPluginTools } from "./claudeTools";
import { fs } from "./ipc";
import { setExtensionLanguages } from "./languages";
import { setExtensionServers } from "./lsp";
import { extensionConfiguration, setExtensionSettings } from "./extensionSettings";
import { activateExtensions, setExtensionCommands, unloadExtension } from "./extensionHost";
import { notify, notifyError, notifyInfo, notifyWarning } from "./notify";
import { parseJsonc, settings, updateSetting } from "./settings";
import { setExtensionSnippets } from "./snippets";
import { setExtensionIconThemes } from "./iconThemes";
import { setGrammars } from "./textmate";
import { type ColorTheme, setExtensionThemes, THEMES } from "./themes";
import { openPick, showSidebar } from "./ui";
import { workspace } from "./workspace";
import { t as tx } from "./i18n";

export interface InstalledExtension extends ExtensionManifest {
  dir: string;
  enabled: boolean;
  /** D'où vient `enabled` : choix global, ou choix du projet ouvert. */
  activation: Activation;
  /** Raison pour laquelle l'extension n'est pas chargée (version d'Atlas trop ancienne). */
  blocked?: string;
  /** `open-vsx` : installée depuis Open VSX, ses mises à jour y sont cherchées. */
  source?: string;
}

const [installed, setInstalled] = createSignal<InstalledExtension[]>([]);
export { installed };

const join = (dir: string, rel: string) => dir + (dir.includes("\\") ? "\\" + rel.replace(/\//g, "\\") : "/" + rel);
const parent = (rel: string) => rel.replace(/[^/]*$/, "");

/** Thème VS Code avec les thèmes qu'il inclut (`include`, au plus 5 niveaux). */
async function readVsTheme(dir: string, rel: string, depth = 0): Promise<VsTheme | Record<string, any>> {
  const raw = parseJsonc(await fs.readFile(join(dir, rel))) as VsTheme;
  if (!raw || typeof raw !== "object" || typeof raw.include !== "string" || depth >= 5) return raw;
  const included = (parent(rel) + raw.include).replace(/(^|\/)\.\//g, "$1");
  if (included.split("/").includes("..")) return raw;
  return mergeVsThemes((await readVsTheme(dir, included, depth + 1)) as VsTheme, raw);
}

/** Commentaires et paires de caractères d'un langage, d'après sa configuration VS Code. */
async function readLanguageData(dir: string, rel: string): Promise<LanguageData | undefined> {
  try {
    return languageData(parseJsonc(await fs.readFile(join(dir, rel))));
  } catch (e) {
    console.warn(`[extensions] configuration de langage ${rel} illisible`, e);
    return undefined;
  }
}

async function loadTheme(ext: InstalledExtension, t: ThemeContribution): Promise<ColorTheme | null> {
  try {
    const raw = await readVsTheme(ext.dir, t.path);
    const base = t.dark ? THEMES[0] : THEMES[1];
    return isAtlasTheme(raw) ? atlasTheme(raw, t, base) : vsThemeToAtlas(raw as VsTheme, t, base);
  } catch (e) {
    console.warn(`[extensions] thème ${t.path} de ${ext.id} illisible`, e);
    return null;
  }
}

/** Relit les extensions installées et remplace leurs contributions. */
export async function loadExtensions() {
  let list: Array<{ id: string; dir: string; kind: PackageKind; manifest: string; source?: string | null }>;
  try {
    list = await invoke("extensions_list");
  } catch (e) {
    console.warn("[extensions] liste illisible", e);
    return;
  }
  const version = await getVersion().catch(() => "0.0.0");
  const root = workspace();
  const project = root ? settings["extensions.projects"][projectKey(root)] : undefined;
  const all: InstalledExtension[] = list.map((item) => {
    let raw: unknown = {};
    try {
      raw = parseJsonc(item.manifest);
    } catch {
      /* manifeste illisible : extension sans contribution */
    }
    const manifest = parseManifest(item.id, item.kind, raw);
    const granted = settings["extensions.granted"][item.id];
    const withdrawn = blockReason(blocklist(), item.id, manifest.version);
    const blocked = withdrawn
      ? `retirée du catalogue : ${withdrawn}`
      : !satisfies(version, manifest.engine)
      ? `demande Atlas ${manifest.engine}`
      : (manifest.main || manifest.claudePlugin) && (!granted || missingPermissions(manifest.permissions, granted).length)
        ? "droits non accordés"
        : undefined;
    const state = activation(item.id, settings["extensions.disabled"], project);
    return { ...manifest, dir: item.dir, activation: state, enabled: state === "enabled" || state === "projectEnabled", blocked, source: item.source ?? undefined };
  });
  setInstalled(all);
  // L'index (et sa liste de blocage) se lit en arrière-plan, sans retarder le démarrage ; les
  // mises à jour automatiques (option) suivent.
  void Promise.all([loadOpenVsxUpdates(), loadExtensionIndex()]).then(() => autoUpdateExtensions());
  const active = all.filter((e) => e.enabled && !e.blocked);

  const themes = await Promise.all(active.flatMap((e) => e.themes.map((t) => loadTheme(e, t))));
  setExtensionThemes(themes.filter((t): t is ColorTheme => !!t));
  const languages = await Promise.all(active.flatMap((e) => e.languages.map(async (l) => ({ ...l, data: l.configuration ? await readLanguageData(e.dir, l.configuration) : undefined }))));
  setExtensionIconThemes(
    active.flatMap((e) => e.iconThemes.map((t) => ({ ...t, dir: e.dir, extension: e.displayName }))),
    Object.fromEntries(languages.flatMap((l) => l.extensions.map((ext) => [ext, l.id]))),
  );
  setGrammars(active.flatMap((e) => e.grammars.map((g) => ({ scopeName: g.scopeName, file: join(e.dir, g.path), injectTo: g.injectTo }))));
  setExtensionLanguages(languages);
  setExtensionSnippets(
    active.flatMap((e) => e.snippets.map((s) => ({ language: s.language, file: join(e.dir, s.path) }))),
    Object.fromEntries(languages.flatMap((l) => l.extensions.map((ext) => [ext, l.id]))),
  );
  setExtensionSettings(active.flatMap((e) => e.settings));
  setExtensionServers(active.flatMap((e) => e.servers.map((s) => ({ ...s, extension: e.id, configuration: () => extensionConfiguration(e.id) }))));
  // Import tardif : `commands` importe ce module.
  const { commands } = await import("./commands");
  setExtensionCommands(active, new Set(commands.map((c) => c.id)));
  setClaudePluginDirs(active.flatMap((e) => (e.claudePlugin ? [join(e.dir, e.claudePlugin)] : [])));
  // Outils MCP accordés sans demande : le nom du plugin, lu dans son manifeste, les préfixe.
  const withTools = active.filter((e) => e.claudePlugin && e.permissions.some((p) => p.startsWith("claude-tool:")));
  const tools = await Promise.all(
    withTools.map(async (e) => {
      const plugin = await claudePluginOf(e).catch(() => null);
      const entries = e.permissions.filter((p) => p.startsWith("claude-tool:")).map((p) => p.slice("claude-tool:".length));
      return plugin ? [{ plugin: plugin.name, extensionName: e.displayName, entries }] : [];
    }),
  );
  setPluginTools(tools.flat());
  await setClaudeActions(
    active.flatMap((e) => e.claudeActions.map((a) => ({ ...a, extensionName: e.displayName }))),
    Object.fromEntries(active.flatMap((e) => e.languages.flatMap((l) => l.extensions.map((x) => [x.replace(/^\./, "").toLowerCase(), l.id])))),
  );
  void activateExtensions(active);
}

/** Dossiers des plugins Claude Code des extensions actives, passés à chaque nouvelle session. */
export const [claudePluginDirs, setClaudePluginDirs] = createSignal<string[]>([]);

/** Contenu du plugin Claude Code d'une extension installée. */
export const claudePluginOf = (ext: ExtensionManifest): Promise<ClaudePluginInventory> =>
  invoke("extension_claude_plugin", { id: ext.id, plugin: ext.claudePlugin });

/**
 * Une extension avec code ou avec un plugin Claude Code ne se charge qu'une fois ses droits accordés
 * (aucun droit : le code tourne quand même isolé, l'utilisateur l'accepte une fois). Renvoie `false`
 * si l'utilisateur refuse.
 */
async function askPermissions(ext: ExtensionManifest): Promise<boolean> {
  if (!ext.main && !ext.claudePlugin) return true;
  const granted = settings["extensions.granted"][ext.id];
  if (granted && !missingPermissions(ext.permissions, granted).length) return true;
  let plugin: ClaudePluginInventory | undefined;
  if (ext.claudePlugin) {
    try {
      plugin = await claudePluginOf(ext);
    } catch (e) {
      notifyError(`${ext.displayName} : plugin Claude Code illisible (${e})`);
      return false;
    }
  }
  // Dialogue du système : le texte entier est lisible, sur plusieurs lignes.
  const { message, warning } = consentMessage(ext, plugin);
  const allowed = await ask(message, { title: "Atlas — droits de l'extension", kind: warning ? "warning" : "info", okLabel: "Autoriser et activer", cancelLabel: "Ne pas activer" });
  if (!allowed) return false;
  await updateSetting("extensions.granted", { ...settings["extensions.granted"], [ext.id]: ext.permissions });
  return true;
}

/** Résumé des contributions, pour la liste et les notifications. */
export function contributions(e: ExtensionManifest): string {
  const out: string[] = [];
  const count = (n: number, one: string, many: string) => n && out.push(`${n} ${n > 1 ? many : one}`);
  count(e.themes.length, "thème", "thèmes");
  count(e.iconThemes.length, "thème d'icônes", "thèmes d'icônes");
  count(e.snippets.length, "fichier de snippets", "fichiers de snippets");
  count(e.languages.length, "langage", "langages");
  count(e.servers.length, "serveur de langage", "serveurs de langage");
  count(e.settings.length, "paramètre", "paramètres");
  count(e.commands.length, "commande", "commandes");
  if (e.diagnostics.length) out.push("analyse des fichiers");
  if (e.contextProviders.length) out.push(`mentions ${e.contextProviders.map((p) => `@${p.name}`).join(", ")}`);
  count(e.agentChecks.length, "vérification du lot de Claude", "vérifications du lot de Claude");
  count(e.claudeActions.length, "action Claude", "actions Claude");
  if (e.claudePlugin) out.push("plugin Claude Code");
  return out.join(", ") || "aucune contribution utilisable";
}

function choose(placeholder: string, items: Array<{ id: string; label: string; detail?: string }>): Promise<string | null> {
  return new Promise((resolve) => openPick({ placeholder, items, onAccept: resolve, onCancel: () => resolve(null) }));
}

/** Active ou désactive `id` partout ; un choix contraire du projet ouvert est oublié. */
export async function setEnabled(id: string, enabled: boolean) {
  const ext = installed().find((e) => e.id === id);
  if (enabled && ext && !(await askPermissions(ext))) return;
  const rest = settings["extensions.disabled"].filter((x) => x !== id);
  await updateSetting("extensions.disabled", enabled ? rest : [...rest, id]);
  const root = workspace();
  if (root) await updateSetting("extensions.projects", withProjectChoice(settings["extensions.projects"], projectKey(root), id, null));
  await loadExtensions();
}

/** Active ou désactive `id` dans le projet ouvert seulement ; `null` : comme ailleurs. */
export async function setEnabledHere(id: string, choice: "enabled" | "disabled" | null) {
  const root = workspace();
  if (!root) return;
  const ext = installed().find((e) => e.id === id);
  if (choice === "enabled" && ext && !(await askPermissions(ext))) return;
  await updateSetting("extensions.projects", withProjectChoice(settings["extensions.projects"], projectKey(root), id, choice));
  await loadExtensions();
}

/** Bouton d'activation de la vue : sans projet ouvert, bascule ; sinon, choix entre ce projet et partout. */
export function chooseActivation(e: InstalledExtension) {
  if (!workspace()) return void setEnabled(e.id, !e.enabled);
  const actions: Record<Activation, Array<{ id: string; label: string; detail: string; run: () => Promise<void> }>> = {
    enabled: [
      { id: "here", label: tx("Désactiver dans ce projet"), detail: tx("Reste active dans les autres projets"), run: () => setEnabledHere(e.id, "disabled") },
      { id: "all", label: tx("Désactiver partout"), detail: "", run: () => setEnabled(e.id, false) },
    ],
    disabled: [
      { id: "here", label: tx("Activer dans ce projet seulement"), detail: tx("Reste désactivée dans les autres projets"), run: () => setEnabledHere(e.id, "enabled") },
      { id: "all", label: tx("Activer partout"), detail: "", run: () => setEnabled(e.id, true) },
    ],
    projectDisabled: [
      { id: "here", label: tx("Réactiver dans ce projet"), detail: tx("Désactivée ici seulement"), run: () => setEnabledHere(e.id, null) },
      { id: "all", label: tx("Désactiver partout"), detail: "", run: () => setEnabled(e.id, false) },
    ],
    projectEnabled: [
      { id: "here", label: tx("Désactiver dans ce projet"), detail: tx("Activée ici seulement"), run: () => setEnabledHere(e.id, null) },
      { id: "all", label: tx("Activer partout"), detail: "", run: () => setEnabled(e.id, true) },
    ],
  };
  const items = actions[e.activation];
  openPick({
    placeholder: e.displayName,
    items: items.map(({ id, label, detail }) => ({ id, label, detail })),
    onAccept: (id) => void items.find((i) => i.id === id)?.run(),
  });
}

/** À l'ouverture d'un autre projet : ses choix d'extensions s'appliquent. */
export function reloadForWorkspace() {
  if (Object.keys(settings["extensions.projects"]).length) void loadExtensions();
  else void refreshClaudeActionsRoot();
}

/** Extension en cours d'installation ou de désinstallation (identifiant), pour la vue. */
const [busy, setBusy] = createSignal<string | null>(null);
export { busy };

/**
 * Redemande les droits d'une extension bloquée faute d'accord (demande fermée sans réponse,
 * droits retirés dans les paramètres, ou mise à jour qui en demande de nouveaux).
 */
export async function grantPermissions(ext: InstalledExtension) {
  if (await askPermissions(ext)) await loadExtensions();
}

export async function uninstallExtension(ext: InstalledExtension) {
  const sure = await ask(`Désinstaller ${ext.displayName} ${ext.version} ?\n\nSes fichiers et les droits accordés seront supprimés.`, {
    title: "Atlas — extensions",
    kind: "warning",
    okLabel: "Désinstaller",
    cancelLabel: "Annuler",
  });
  if (!sure) return;
  setBusy(ext.id);
  try {
    await invoke("extension_uninstall", { id: ext.id });
    unloadExtension(ext.id);
    const { [ext.id]: _forgotten, ...granted } = settings["extensions.granted"];
    await updateSetting("extensions.granted", granted);
    await updateSetting("extensions.disabled", settings["extensions.disabled"].filter((x) => x !== ext.id));
    await loadExtensions();
    notify(`${ext.displayName} désinstallée.`);
  } catch (e) {
    notifyError(`Extension ${ext.displayName} : ${e}`);
  } finally {
    setBusy(null);
  }
}

// ── Recommandations du projet et Open VSX ──────────────────────────────────

export interface Recommendation {
  id: string;
  /** Fiche Open VSX, une fois lue (null : introuvable ou hors ligne). */
  info?: { displayName: string; description: string; version: string } | null;
}

const [recommendations, setRecommendations] = createSignal<Recommendation[]>([]);
export { recommendations };
const infoCache = new Map<string, Promise<Recommendation["info"]>>();

function openVsxInfo(id: string): Promise<Recommendation["info"]> {
  let p = infoCache.get(id);
  if (!p) {
    p = invoke<string>("extension_open_vsx_info", { id }).then(
      (text) => {
        const m = JSON.parse(text);
        return { displayName: String(m.displayName || m.name || id), description: String(m.description ?? ""), version: String(m.version ?? "") };
      },
      () => null,
    );
    infoCache.set(id, p);
  }
  return p;
}

/** Recommandations de `.atlas/extensions.json` puis `.vscode/extensions.json` du projet `root`. */
export async function loadRecommendations(root: string | null) {
  if (!root) return setRecommendations([]);
  const ids: string[] = [];
  for (const dir of [".atlas", ".vscode"]) {
    const text = await fs.readFile(join(join(root, dir), "extensions.json")).catch(() => null);
    if (!text) continue;
    try {
      ids.push(...parseRecommendations(parseJsonc(text)));
    } catch {
      /* fichier mal formé : ignoré */
    }
  }
  const unique = [...new Set(ids)];
  setRecommendations(unique.map((id) => ({ id })));
  // Fiches Open VSX des extensions non installées, lues en arrière-plan.
  for (const id of unique) {
    if (installed().some((e) => e.id === id)) continue;
    void openVsxInfo(id).then((info) => setRecommendations((list) => list.map((r) => (r.id === id ? { ...r, info } : r))));
  }
}

// Dernière version publiée sur Open VSX des extensions qui en viennent.
const [openVsxLatest, setOpenVsxLatest] = createSignal<Record<string, string | null>>({});

/** Cherche sur Open VSX les nouvelles versions des extensions qui en viennent (une fois par session, sauf `force`). */
export async function loadOpenVsxUpdates(force = false) {
  const ids = installed()
    .filter((e) => e.source === "open-vsx")
    .map((e) => e.id);
  if (force) for (const id of ids) infoCache.delete(id);
  const found = await Promise.all(ids.map(async (id) => [id, (await openVsxInfo(id))?.version ?? null] as const));
  setOpenVsxLatest(Object.fromEntries(found));
}

/** Extensions d'Open VSX dont une version plus récente y est publiée. */
export const openVsxUpdates = () => openVsxPending(installed(), openVsxLatest());

/** Télécharge et installe la dernière version de `id` depuis Open VSX. */
export async function installFromOpenVsx(id: string, auto = false) {
  setBusy(id);
  try {
    await invoke<string>("extension_install_open_vsx", { id });
    await afterInstall(id, auto);
  } catch (e) {
    notifyError(`Installation de ${id} impossible : ${e}`);
  } finally {
    setBusy(null);
  }
}

// ── Index Git des extensions Atlas ─────────────────────────────────────────

const [extensionIndex, setExtensionIndex] = createSignal<IndexExtension[]>([]);
const [blocklist, setBlocklist] = createSignal<BlockedExtension[]>([]);
const [indexError, setIndexError] = createSignal<string | null>(null);
const [appVersion, setAppVersion] = createSignal("0.0.0");
export { appVersion, extensionIndex, indexError };
let indexLoaded: Promise<void> | null = null;

/** Lit l'index (une fois par session, ou à nouveau avec `force`) ; hors ligne, la vue l'indique. */
export function loadExtensionIndex(force = false): Promise<void> {
  if (!indexLoaded || force) {
    indexLoaded = (async () => {
      setAppVersion(await getVersion().catch(() => "0.0.0"));
      try {
        const raw = JSON.parse(await invoke<string>("extension_index"));
        // Liste de blocage : ses versions ne sont pas proposées ; une extension active qui y figure
        // est arrêtée, et l'utilisateur prévenu.
        const list = parseBlocklist(raw);
        setExtensionIndex(
          parseExtensionIndex(raw)
            .map((e) => ({ ...e, versions: e.versions.filter((v) => !blockReason(list, e.id, v.version)) }))
            .filter((e) => e.versions.length),
        );
        setIndexError(null);
        const hit = installed().filter((e) => e.enabled && !e.blocked && blockReason(list, e.id, e.version));
        setBlocklist(list);
        if (hit.length) {
          for (const e of hit) notifyError(`${e.displayName} a été retirée du catalogue Atlas (${blockReason(list, e.id, e.version)}) : elle est désactivée.`);
          await loadExtensions();
        }
      } catch (e) {
        setIndexError(String(e));
      }
    })();
  }
  return indexLoaded;
}

const detailsCache = new Map<string, Promise<IndexDetails>>();
const imageCache = new Map<string, Promise<string | null>>();

/** Fiche détaillée de `id` dans le catalogue (lue une fois par session). */
export function indexDetails(id: string): Promise<IndexDetails> {
  let p = detailsCache.get(id);
  if (!p) {
    p = invoke<string>("extension_index_details", { id }).then((text) => parseIndexDetails(JSON.parse(text)));
    p.catch(() => detailsCache.delete(id));
    detailsCache.set(id, p);
  }
  return p;
}

/** Capture d'écran d'une fiche, en `data:` ; null si elle est illisible. */
export function indexImage(url: string): Promise<string | null> {
  let p = imageCache.get(url);
  if (!p) {
    p = invoke<string>("extension_index_image", { url }).catch(() => null);
    imageCache.set(url, p);
  }
  return p;
}

/** Mises à jour de l'index pour les extensions installées. */
export function indexUpdates(): Array<{ ext: InstalledExtension; entry: IndexExtension; version: string }> {
  return installed().flatMap((ext) => {
    const entry = extensionIndex().find((e) => e.id === ext.id);
    const update = entry && indexUpdate(entry, ext.version, appVersion());
    return entry && update ? [{ ext, entry, version: update.version }] : [];
  });
}

/** Télécharge `id` `version` d'après l'index ; Atlas vérifie la somme SHA-256 puis installe. */
export async function installFromIndex(id: string, version: string, auto = false) {
  setBusy(id);
  try {
    await invoke<string>("extension_install_index", { id, version });
    await afterInstall(id, auto);
  } catch (e) {
    notifyError(`Installation de ${id} impossible : ${e}`);
  } finally {
    setBusy(null);
  }
}

const vsxDetailsCache = new Map<string, Promise<OpenVsxDetails>>();

/** Fiche complète de `id` sur Open VSX : métadonnées, contributions et README (une fois par session). */
export function openVsxDetails(id: string): Promise<OpenVsxDetails> {
  let p = vsxDetailsCache.get(id);
  if (!p) {
    p = invoke<string>("extension_open_vsx_details", { id }).then((text) => parseOpenVsxDetails(id, JSON.parse(text)));
    p.catch(() => vsxDetailsCache.delete(id));
    vsxDetailsCache.set(id, p);
  }
  return p;
}

/** README de l'extension installée `id` ; vide si elle n'en a pas. */
export function installedReadme(id: string): Promise<string> {
  return invoke<string>("extension_readme", { id });
}

/** Recherche `query` sur Open VSX, 30 résultats à partir de `offset`, dans la catégorie Open VSX
 * `category` s'il y en a une (sans texte : les plus téléchargées de la catégorie). */
export async function searchOpenVsx(query: string, offset = 0, category: string | null = null) {
  return parseOpenVsxSearch(JSON.parse(await invoke<string>("extension_open_vsx_search", { query, offset, category })));
}

/** Installe un paquet `.atlasx` ou `.vsix` choisi sur le disque. */
export async function installFromFile() {
  const file = await open({
    title: "Installer une extension",
    filters: [{ name: "Extensions Atlas ou VS Code", extensions: ["atlasx", "vsix"] }],
  });
  if (typeof file !== "string") return;
  try {
    const id = await invoke<string>("extension_install", { path: file });
    await afterInstall(id);
  } catch (e) {
    notifyError(`Installation impossible : ${e}`);
  }
}

/** Après une installation : autorisation des serveurs de langage, puis résumé. */
async function afterInstall(id: string, auto = false) {
  // Mise à jour : l'ancienne version chargée dans le moteur est oubliée.
  unloadExtension(id);
  await loadExtensions();
  const ext = installed().find((e) => e.id === id);
  if (!ext) return;
  // Les serveurs de langage lancent un programme : l'utilisateur les autorise explicitement.
  if (ext.servers.length && ext.enabled) {
    const programs = [...new Set(ext.servers.flatMap((s) => s.commands))].join(", ");
    const answer = await choose(`${ext.displayName} lance ces programmes comme serveurs de langage : ${programs}`, [
      { id: "allow", label: "Autoriser et activer", detail: "les programmes doivent être installés sur votre machine" },
      { id: "deny", label: "Installer sans l'activer" },
    ]);
    if (answer !== "allow") await setEnabled(id, false);
  }
  // Code : droits à accorder (mise à jour : seulement les nouveaux).
  const current = installed().find((e) => e.id === id);
  if ((current?.main || current?.claudePlugin) && current.enabled) {
    if (await askPermissions(current)) await loadExtensions();
    else await setEnabled(id, false);
  }
  const final = installed().find((e) => e.id === id) ?? ext;
  const parts = [auto ? `${final.displayName} mise à jour automatiquement en ${final.version}.` : `${final.displayName} ${final.version} installée : ${contributions(final)}.`];
  if (final.unsupported.length) parts.push(`Pas encore pris en charge : ${final.unsupported.join(", ")}.`);
  if (final.blocked) parts.push(`Non chargée : ${final.blocked}.`);
  if (!final.enabled) parts.push("Désactivée.");
  const actions =
    final.enabled && !final.blocked && final.themes.length
      ? [{ label: "Choisir le thème", run: () => void updateSetting("workbench.colorTheme", final.themes[0].id) }]
      : undefined;
  (final.blocked || final.unsupported.length ? notifyWarning : notifyInfo)(parts.join(" "), actions);
}

// Versions déjà essayées par la mise à jour automatique (une tentative par session).
const autoTried = new Set<string>();
let autoRunning = false;

/**
 * Mise à jour automatique (`extensions.autoUpdate`) : nouvelles versions du catalogue puis d'Open
 * VSX, une à la fois. Celles qui demanderaient quelque chose (nouveaux droits, serveurs de langage)
 * sont signalées et restent à faire depuis la fiche.
 */
export async function autoUpdateExtensions() {
  if (!settings["extensions.autoUpdate"] || autoRunning) return;
  autoRunning = true;
  const held: string[] = [];
  try {
    for (const u of indexUpdates()) {
      const key = `${u.ext.id}@${u.version}`;
      if (autoTried.has(key)) continue;
      autoTried.add(key);
      const next = await indexDetails(u.ext.id).catch(() => null);
      if (next && autoUpdatable(u.ext, settings["extensions.granted"][u.ext.id], next)) await installFromIndex(u.ext.id, u.version, true);
      else held.push(`${u.ext.displayName} ${u.version}`);
    }
    for (const u of openVsxUpdates()) {
      const key = `${u.ext.id}@${u.version}`;
      if (autoTried.has(key)) continue;
      autoTried.add(key);
      if (autoUpdatable(u.ext, settings["extensions.granted"][u.ext.id], null)) await installFromOpenVsx(u.ext.id, true);
      else held.push(`${u.ext.displayName} ${u.version}`);
    }
  } finally {
    autoRunning = false;
  }
  if (held.length) notifyInfo(`Mise à jour à faire depuis la fiche (droits ou programmes à autoriser) : ${held.join(", ")}.`, [{ label: "Extensions", run: () => showSidebar("extensions") }]);
}

/** Liste des extensions installées, puis actions sur celle choisie. */
export async function manageExtensions() {
  await loadExtensions();
  const list = installed();
  if (!list.length) {
    notify("Aucune extension installée.", { actions: [{ label: "Installer depuis un fichier…", run: () => void installFromFile() }] });
    return;
  }
  const id = await choose(
    "Extensions installées",
    list.map((e) => ({
      id: e.id,
      label: `${e.displayName} ${e.version}`,
      detail: [e.blocked ? `bloquée : ${e.blocked}` : e.enabled ? "activée" : "désactivée", contributions(e)].join(" · "),
    })),
  );
  const ext = list.find((e) => e.id === id);
  if (!ext) return;
  const action = await choose(`${ext.displayName} (${ext.id})`, [
    ext.enabled ? { id: "disable", label: "Désactiver" } : { id: "enable", label: "Activer" },
    { id: "uninstall", label: "Désinstaller" },
  ]);
  if (action === "enable" || action === "disable") {
    await setEnabled(ext.id, action === "enable");
    notify(`${ext.displayName} ${action === "enable" ? "activée" : "désactivée"}.`);
  } else if (action === "uninstall") {
    await uninstallExtension(ext);
  }
}
