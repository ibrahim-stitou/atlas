// Icônes de l'interface (Lucide, licence ISC). Import par icône : le paquet complet compte
// plus de 1500 modules, que Vite servirait un par un en développement.
import { Match, Show, Switch } from "solid-js";
import { Dynamic } from "solid-js/web";
import Braces from "lucide-solid/icons/braces";
import Bug from "lucide-solid/icons/bug";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronRight from "lucide-solid/icons/chevron-right";
import Database from "lucide-solid/icons/database";
import File from "lucide-solid/icons/file";
import FileCode from "lucide-solid/icons/file-code";
import FileText from "lucide-solid/icons/file-text";
import Folder from "lucide-solid/icons/folder";
import FolderOpen from "lucide-solid/icons/folder-open";
import GitBranch from "lucide-solid/icons/git-branch";
import Hash from "lucide-solid/icons/hash";
import Image from "lucide-solid/icons/image";
import Lock from "lucide-solid/icons/lock";
import Package from "lucide-solid/icons/package";
import Settings from "lucide-solid/icons/settings";
import SquareTerminal from "lucide-solid/icons/square-terminal";
import Code from "lucide-solid/icons/code-xml";
import { fileBadge, fileIcon, type FileIconKind } from "../lib/fileIcons";
import { extensionIcon } from "../lib/iconThemes";
import { settings } from "../lib/settings";
import type { IconThemeId } from "../lib/themes";

export { default as Bell } from "lucide-solid/icons/bell";
export { default as BellOff } from "lucide-solid/icons/bell-off";
export { default as CircleAlert } from "lucide-solid/icons/circle-exclamation-point";
export { default as CircleX } from "lucide-solid/icons/circle-x";
export { default as FilePlus } from "lucide-solid/icons/file-plus";
export { default as Files } from "lucide-solid/icons/files";
export { default as FolderInput } from "lucide-solid/icons/folder-input";
export { default as FolderPlus } from "lucide-solid/icons/folder-plus";
export { default as Info } from "lucide-solid/icons/info";
export { default as ListTree } from "lucide-solid/icons/list-tree";
export { default as Blocks } from "lucide-solid/icons/blocks";
export { default as TextSearch } from "lucide-solid/icons/text-search";
export { default as Bookmark } from "lucide-solid/icons/bookmark";
export { default as Search } from "lucide-solid/icons/search";
export { default as Sparkles } from "lucide-solid/icons/sparkles";
export { default as TriangleAlert } from "lucide-solid/icons/triangle-exclamation-point";
export { default as X } from "lucide-solid/icons/x";
export { default as Palette } from "lucide-solid/icons/palette";
export { default as Download } from "lucide-solid/icons/download";
export { default as PackagePlus } from "lucide-solid/icons/package-plus";
export { default as ShieldCheck } from "lucide-solid/icons/shield-check";
export { default as Power } from "lucide-solid/icons/power";
export { default as Puzzle } from "lucide-solid/icons/puzzle";
export { default as Trash2 } from "lucide-solid/icons/trash";
export { default as RotateCcw } from "lucide-solid/icons/rotate-ccw";
export { default as History } from "lucide-solid/icons/rotate-ccw-clock";
export { default as Pencil } from "lucide-solid/icons/pen";
export { default as ScanSearch } from "lucide-solid/icons/scan-search";
export { default as FileJson } from "lucide-solid/icons/file-braces";
export { Bug, ChevronDown, ChevronRight, GitBranch, Settings };

const BY_KIND: Record<FileIconKind, typeof File> = {
  code: FileCode,
  json: Braces,
  markup: Code,
  style: Hash,
  text: FileText,
  image: Image,
  config: Settings,
  package: Package,
  lock: Lock,
  database: Database,
  shell: SquareTerminal,
  git: GitBranch,
  file: File,
};

/** Image d'un thème d'icônes d'extension, à la taille des icônes intégrées. */
function ThemeImage(props: { src: string; size?: number }) {
  return <img class="file-icon" src={props.src} width={props.size ?? 15} height={props.size ?? 15} alt="" draggable={false} />;
}

export function FileIcon(props: { name: string; size?: number; iconTheme?: IconThemeId }) {
  const spec = () => fileIcon(props.name);
  const chosen = () => props.iconTheme ?? settings["workbench.iconTheme"];
  const image = () => extensionIcon(chosen(), props.name);
  // Thème d'extension : icônes intégrées en couleurs pour ce qu'il ne couvre pas, et pendant sa lecture.
  const mode = () => (chosen().startsWith("ext:") ? "colored" : chosen());
  return (
    <Switch>
      <Match when={image()}>{(src) => <ThemeImage src={src()} size={props.size} />}</Match>
      <Match when={mode() === "badges"}>
        <span class="file-badge" style={{ "--badge": spec().color }}>
          {fileBadge(props.name)}
        </span>
      </Match>
      <Match when={mode() === "colored" || mode() === "mono"}>
        <Dynamic
          component={BY_KIND[spec().kind]}
          class="file-icon"
          size={props.size ?? 15}
          color={mode() === "mono" ? "currentColor" : spec().color}
          stroke-width={1.75}
        />
      </Match>
    </Switch>
  );
}

export function FolderIcon(props: { open: boolean; name?: string; size?: number; iconTheme?: IconThemeId }) {
  const chosen = () => props.iconTheme ?? settings["workbench.iconTheme"];
  const image = () => extensionIcon(chosen(), props.name ?? "", { dir: true, open: props.open });
  const mode = () => (chosen().startsWith("ext:") ? "colored" : chosen());
  return (
    <Show when={mode() !== "none"}>
      <Show
        when={image()}
        fallback={
          <Dynamic
            component={props.open ? FolderOpen : Folder}
            class="file-icon"
            size={props.size ?? 15}
            color={mode() === "colored" || mode() === "badges" ? "#c09553" : "currentColor"}
            stroke-width={1.75}
          />
        }
      >
        {(src) => <ThemeImage src={src()} size={props.size} />}
      </Show>
    </Show>
  );
}
export { default as FlaskConical } from "lucide-solid/icons/flask-conical";
export { default as Play } from "lucide-solid/icons/play";
export { default as Square } from "lucide-solid/icons/square";
export { default as RefreshCw } from "lucide-solid/icons/refresh-cw";
export { default as Pin } from "lucide-solid/icons/pin";
export { default as Shapes } from "lucide-solid/icons/shapes";
