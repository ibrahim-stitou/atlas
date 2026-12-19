// Extensions installées : lecture au démarrage, enregistrement de leurs contributions (thèmes,
// snippets, langages, serveurs de langage), installation depuis un fichier et gestion.
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { createSignal } from "solid-js";
import { atlasTheme, type ExtensionManifest, isAtlasTheme, mergeVsThemes, type PackageKind, parseManifest, satisfies, type ThemeContribution, type VsTheme, vsThemeToAtlas } from "./extensionsLogic";
import { fs } from "./ipc";
import { setExtensionLanguages } from "./languages";
import { setExtensionServers } from "./lsp";
import { notify, notifyError, notifyWarning } from "./notify";
import { parseJsonc, settings, updateSetting } from "./settings";
import { setExtensionSnippets } from "./snippets";
import { type ColorTheme, setExtensionThemes, THEMES } from "./themes";
import { openPick } from "./ui";

export interface InstalledExtension extends ExtensionManifest {
  dir: string;
  enabled: boolean;
  /** Raison pour laquelle l'extension n'est pas chargée (version d'Atlas trop ancienne). */
  blocked?: string;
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
  let list: Array<{ id: string; dir: string; kind: PackageKind; manifest: string }>;
  try {
    list = await invoke("extensions_list");
  } catch (e) {
    console.warn("[extensions] liste illisible", e);
    return;
  }
  const version = await getVersion().catch(() => "0.0.0");
  const disabled = new Set(settings["extensions.disabled"]);
  const all: InstalledExtension[] = list.map((item) => {
    let raw: unknown = {};
    try {
      raw = parseJsonc(item.manifest);
    } catch {
      /* manifeste illisible : extension sans contribution */
    }
    const manifest = parseManifest(item.id, item.kind, raw);
    const blocked = satisfies(version, manifest.engine) ? undefined : `demande Atlas ${manifest.engine}`;
    return { ...manifest, dir: item.dir, enabled: !disabled.has(item.id), blocked };
  });
  setInstalled(all);
  const active = all.filter((e) => e.enabled && !e.blocked);

  const themes = await Promise.all(active.flatMap((e) => e.themes.map((t) => loadTheme(e, t))));
  setExtensionThemes(themes.filter((t): t is ColorTheme => !!t));
  const languages = active.flatMap((e) => e.languages);
  setExtensionLanguages(languages);
  setExtensionSnippets(
    active.flatMap((e) => e.snippets.map((s) => ({ language: s.language, file: join(e.dir, s.path) }))),
    Object.fromEntries(languages.flatMap((l) => l.extensions.map((ext) => [ext, l.id]))),
  );
  setExtensionServers(active.flatMap((e) => e.servers));
}

/** Résumé des contributions, pour la liste et les notifications. */
export function contributions(e: ExtensionManifest): string {
  const out: string[] = [];
  const count = (n: number, one: string, many: string) => n && out.push(`${n} ${n > 1 ? many : one}`);
  count(e.themes.length, "thème", "thèmes");
  count(e.snippets.length, "fichier de snippets", "fichiers de snippets");
  count(e.languages.length, "langage", "langages");
  count(e.servers.length, "serveur de langage", "serveurs de langage");
  return out.join(", ") || "aucune contribution utilisable";
}

function choose(placeholder: string, items: Array<{ id: string; label: string; detail?: string }>): Promise<string | null> {
  return new Promise((resolve) => openPick({ placeholder, items, onAccept: resolve, onCancel: () => resolve(null) }));
}

async function setEnabled(id: string, enabled: boolean) {
  const rest = settings["extensions.disabled"].filter((x) => x !== id);
  await updateSetting("extensions.disabled", enabled ? rest : [...rest, id]);
  await loadExtensions();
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
    // Les serveurs de langage lancent un programme : l'utilisateur les autorise explicitement.
    await loadExtensions();
    const ext = installed().find((e) => e.id === id);
    if (!ext) return;
    if (ext.servers.length && ext.enabled) {
      const programs = [...new Set(ext.servers.flatMap((s) => s.commands))].join(", ");
      const answer = await choose(`${ext.displayName} lance ces programmes comme serveurs de langage : ${programs}`, [
        { id: "allow", label: "Autoriser et activer", detail: "les programmes doivent être installés sur votre machine" },
        { id: "deny", label: "Installer sans l'activer" },
      ]);
      if (answer !== "allow") await setEnabled(id, false);
    }
    const final = installed().find((e) => e.id === id) ?? ext;
    const parts = [`${final.displayName} ${final.version} installée : ${contributions(final)}.`];
    if (final.unsupported.length) parts.push(`Pas encore pris en charge : ${final.unsupported.join(", ")}.`);
    if (final.blocked) parts.push(`Non chargée : ${final.blocked}.`);
    if (!final.enabled) parts.push("Désactivée.");
    (final.blocked || final.unsupported.length ? notifyWarning : notify)(parts.join(" "));
    if (final.enabled && !final.blocked && final.themes.length) {
      notify(`Thème disponible : ${final.themes.map((t) => t.label).join(", ")}.`, {
        actions: [{ label: "Choisir le thème", run: () => void updateSetting("workbench.colorTheme", final.themes[0].id) }],
      });
    }
  } catch (e) {
    notifyError(`Installation impossible : ${e}`);
  }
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
  try {
    if (action === "enable" || action === "disable") {
      await setEnabled(ext.id, action === "enable");
      notify(`${ext.displayName} ${action === "enable" ? "activée" : "désactivée"}.`);
    } else if (action === "uninstall") {
      await invoke("extension_uninstall", { id: ext.id });
      await updateSetting("extensions.disabled", settings["extensions.disabled"].filter((x) => x !== ext.id));
      await loadExtensions();
      notify(`${ext.displayName} désinstallée.`);
    }
  } catch (e) {
    notifyError(`Extension ${ext.displayName} : ${e}`);
  }
}
