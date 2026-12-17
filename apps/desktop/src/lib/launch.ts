// Configurations de lancement : .atlas/launch.json et .vscode/launch.json (format VS Code).
import { createSignal } from "solid-js";
import { type CustomLaunch, startDebugging } from "./debug";
import { type LaunchConfig, launchTemplate, type TemplateLanguage, parseLaunchJson, substituteVars } from "./debugLogic";
import { fs } from "./ipc";
import { notifyInfo } from "./notify";
import { parseJsonc } from "./taskLogic";
import { activePath, editorHooks, openFile, workspace } from "./workspace";

export interface NamedConfig extends LaunchConfig {
  /** Fichier d'origine, relatif à la racine. */
  source: string;
}

export const [launchConfigs, setLaunchConfigs] = createSignal<NamedConfig[]>([]);
/** Nom de la configuration choisie ; null : le fichier actif. */
export const [selectedConfig, setSelectedConfig] = createSignal<string | null>(null);

const sep = (root: string) => (root.includes("\\") ? "\\" : "/");
// .lumen/ : dossier des projets créés quand l'application s'appelait Lumen.
const SOURCES = [".atlas/launch.json", ".lumen/launch.json", ".vscode/launch.json"];

export async function loadLaunchConfigs() {
  const root = workspace();
  if (!root) return setLaunchConfigs([]);
  const out: NamedConfig[] = [];
  for (const rel of SOURCES) {
    const text = await fs.readFile(`${root}${sep(root)}${rel.replace("/", sep(root))}`).catch(() => null);
    if (text) out.push(...parseLaunchJson(text, parseJsonc).map((c) => ({ ...c, source: rel })));
  }
  setLaunchConfigs(out);
  if (selectedConfig() && !out.some((c) => c.name === selectedConfig())) setSelectedConfig(null);
}

editorHooks.saved.push((path) => {
  if (/[\/]\.(atlas|lumen|vscode)[\/]launch\.json$/i.test(path)) void loadLaunchConfigs();
});

/** Lance la configuration choisie (F5), ou le fichier actif. */
export function startSelected() {
  const config = launchConfigs().find((c) => c.name === selectedConfig());
  return config ? startConfig(config) : startDebugging();
}

export function startConfig(config: LaunchConfig) {
  const root = workspace();
  if (!root) return notifyInfo("Ouvrez un dossier avant de déboguer.");
  const { name: _name, source: _source, ...body } = config as NamedConfig;
  const custom: CustomLaunch = {
    name: config.name,
    program: activePath() ?? root,
    type: config.type,
    request: config.request,
    launch: () => substituteVars({ cwd: root, ...body }, { workspaceFolder: root, file: activePath() ?? undefined }),
  };
  return startDebugging(custom);
}

/** Ouvre le launch.json du projet, créé avec des exemples s'il n'existe pas. */
export async function openLaunchJson() {
  const root = workspace();
  if (!root) return notifyInfo("Ouvrez un dossier.");
  const s = sep(root);
  for (const rel of SOURCES) {
    const path = `${root}${s}${rel.replace("/", s)}`;
    if ((await fs.readFile(path).catch(() => null)) !== null) return void openFile(path);
  }
  await fs.createDir(root, ".vscode").catch(() => {});
  const path = `${root}${s}.vscode${s}launch.json`;
  const names = await fs.listDir(root).then((es) => es.map((e) => e.name.toLowerCase()), () => [] as string[]);
  const ext = activePath()?.split(".").pop()?.toLowerCase() ?? "";
  const language: TemplateLanguage =
    ext === "php" || names.includes("composer.json") || names.includes("artisan")
      ? "php"
      : ext === "java" || ext === "kt" || names.includes("pom.xml") || names.includes("build.gradle") || names.includes("build.gradle.kts")
        ? "java"
      : ext === "rs" || names.includes("cargo.toml")
        ? "rust"
        : ext === "py" || names.includes("pyproject.toml") || names.includes("requirements.txt")
          ? "python"
          : /^[mc]?[jt]s$/.test(ext) || names.includes("package.json")
            ? "node"
            : "python";
  await fs.writeFile(path, launchTemplate(language));
  await loadLaunchConfigs();
  await openFile(path);
}
