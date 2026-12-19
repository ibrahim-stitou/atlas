// Thèmes d'icônes de fichiers des extensions (format VS Code). Le thème actif n'est lu qu'à son
// premier affichage, et chaque image SVG qu'au premier fichier qui l'utilise.
import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { type IconTheme, iconFor, parseIconTheme } from "./extensionsLogic";
import { fs } from "./ipc";
import { parseJsonc } from "./settings";
import { activeTheme } from "./theme";

export interface ExtensionIconTheme {
  id: string;
  label: string;
  /** Chemin du thème dans le paquet, et dossier du paquet. */
  path: string;
  dir: string;
  extension: string;
}

const [list, setList] = createSignal<ExtensionIconTheme[]>([]);
export const extensionIconThemes = list;
let languages: Record<string, string> = {};

const [themes, setThemes] = createStore<Record<string, IconTheme | null>>({});
const [images, setImages] = createStore<Record<string, string | null>>({});
const pending = new Set<string>();

const join = (dir: string, rel: string) => dir.replace(/[\\/]+$/, "") + (dir.includes("\\") ? "\\" : "/") + rel.split("/").join(dir.includes("\\") ? "\\" : "/");

/** `languageIds` : extension de fichier → identifiant de langage, pour les langages des extensions. */
export function setExtensionIconThemes(next: ExtensionIconTheme[], languageIds: Record<string, string>) {
  languages = languageIds;
  pending.clear();
  setThemes(reconcile({}));
  setImages(reconcile({}));
  setList(next);
}

function theme(id: string): { theme: IconTheme; dir: string } | undefined {
  const t = list().find((x) => x.id === id);
  if (!t) return undefined;
  const loaded = themes[t.id];
  if (loaded === undefined && !pending.has(t.id)) {
    pending.add(t.id);
    fs.readFile(join(t.dir, t.path))
      .then((text) => setThemes(t.id, parseIconTheme(parseJsonc(text), t.path)))
      .catch((e) => {
        console.warn(`[icônes] thème ${t.path} de ${t.extension} illisible`, e);
        setThemes(t.id, null);
      });
  }
  return loaded ? { theme: loaded, dir: t.dir } : undefined;
}

function image(file: string): string | undefined {
  const url = images[file];
  if (url === undefined && !pending.has(file)) {
    pending.add(file);
    fs.readFile(file).then(
      (svg) => setImages(file, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`),
      () => setImages(file, null),
    );
  }
  return url ?? undefined;
}

/** Image du fichier ou dossier `name` dans le thème d'icônes d'extension `themeId`, une fois lue. */
export function extensionIcon(themeId: string, name: string, o: { dir?: boolean; open?: boolean } = {}): string | undefined {
  if (!themeId.startsWith("ext:")) return undefined;
  const t = theme(themeId);
  const rel = t && iconFor(t.theme, name, { ...o, light: !activeTheme().dark, languages });
  return rel ? image(join(t.dir, rel)) : undefined;
}
