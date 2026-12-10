// Icônes de l'interface (Lucide, licence ISC). Import par icône : le paquet complet compte
// plus de 1500 modules, que Vite servirait un par un en développement.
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
import { fileIcon, type FileIconKind } from "../lib/fileIcons";

export { default as Bell } from "lucide-solid/icons/bell";
export { default as CircleAlert } from "lucide-solid/icons/circle-exclamation-point";
export { default as CircleX } from "lucide-solid/icons/circle-x";
export { default as FilePlus } from "lucide-solid/icons/file-plus";
export { default as Files } from "lucide-solid/icons/files";
export { default as FolderInput } from "lucide-solid/icons/folder-input";
export { default as FolderPlus } from "lucide-solid/icons/folder-plus";
export { default as Info } from "lucide-solid/icons/info";
export { default as ListTree } from "lucide-solid/icons/list-tree";
export { default as Search } from "lucide-solid/icons/search";
export { default as Sparkles } from "lucide-solid/icons/sparkles";
export { default as TriangleAlert } from "lucide-solid/icons/triangle-exclamation-point";
export { default as X } from "lucide-solid/icons/x";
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

export function FileIcon(props: { name: string; size?: number }) {
  const spec = () => fileIcon(props.name);
  return (
    <Dynamic
      component={BY_KIND[spec().kind]}
      class="file-icon"
      size={props.size ?? 15}
      color={spec().color}
      stroke-width={1.75}
    />
  );
}

export function FolderIcon(props: { open: boolean; size?: number }) {
  return (
    <Dynamic
      component={props.open ? FolderOpen : Folder}
      class="file-icon"
      size={props.size ?? 15}
      color="#c09553"
      stroke-width={1.75}
    />
  );
}
