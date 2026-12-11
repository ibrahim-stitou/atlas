// État des terminaux : des onglets (groupes), chacun découpé en un ou plusieurs panneaux côte à côte.

import { type Accessor, batch, createSignal } from "solid-js";
import { term, type Shell, type ShellProfile } from "./ipc";
import { notifyInfo } from "./notify";
import { settings } from "./settings";
import { panelTab, setTerminalVisible, showPanel } from "./ui";
import { workspace } from "./workspace";

export interface PaneSpec {
  title?: string;
  /** Programme à lancer ; le shell du profil par défaut s'il est absent. */
  shell?: Shell;
  cwd?: string;
  /** Sortie brute, pour les tâches qui en extraient les problèmes. */
  onOutput?: (data: string) => void;
  onExit?: (code: number | null) => void;
}

export interface Pane {
  key: number;
  spec: PaneSpec;
  title: Accessor<string>;
  setTitle: (t: string) => void;
  exited: Accessor<boolean>;
  setExited: (v: boolean) => void;
}

export interface Group {
  key: number;
  panes: Accessor<Pane[]>;
  setPanes: (p: Pane[]) => void;
  /** Nom donné par l'utilisateur ; sinon le titre du premier panneau. */
  name: Accessor<string | null>;
  setName: (n: string | null) => void;
  focused: Accessor<number>;
  setFocused: (key: number) => void;
}

export const [groups, setGroups] = createSignal<Group[]>([]);
export const [activeGroup, setActiveGroup] = createSignal<number | null>(null);

let counter = 0;

export const groupTitle = (g: Group) => g.name() ?? g.panes()[0]?.title() ?? "Terminal";

export function currentGroup(): Group | null {
  return groups().find((g) => g.key === activeGroup()) ?? null;
}

export function focusedPane(): Pane | null {
  const g = currentGroup();
  return g ? (g.panes().find((p) => p.key === g.focused()) ?? g.panes()[0] ?? null) : null;
}

// ── Profils ────────────────────────────────────────────────────────────────

let profilesLoad: Promise<ShellProfile[]> | null = null;
export const loadProfiles = () => (profilesLoad ??= term.profiles().catch(() => []));

/** Profil choisi dans les paramètres, ou le premier trouvé. */
export async function defaultProfile(): Promise<ShellProfile | null> {
  const list = await loadProfiles();
  const wanted = settings["terminal.defaultProfile"].trim().toLowerCase();
  return list.find((p) => p.id === wanted || p.name.toLowerCase() === wanted) ?? list[0] ?? null;
}

// ── Création et fermeture ──────────────────────────────────────────────────

function makePane(spec: PaneSpec): Pane {
  const key = ++counter;
  const [title, setTitle] = createSignal(spec.title ?? `Terminal ${key}`);
  const [exited, setExited] = createSignal(false);
  return { key, spec, title, setTitle, exited, setExited };
}

/** Ouvre un terminal dans un nouvel onglet, ou à côté du panneau actif avec `split`. */
export function openTerminal(spec: PaneSpec = {}, split = false): Pane | null {
  if (!workspace() && !spec.cwd) {
    notifyInfo("Ouvrez un dossier avant de lancer un terminal.");
    return null;
  }
  const pane = makePane(spec);
  const group = split ? currentGroup() : null;
  batch(() => {
    if (group) {
      group.setPanes([...group.panes(), pane]);
      group.setFocused(pane.key);
    } else {
      const [panes, setPanes] = createSignal([pane]);
      const [name, setName] = createSignal<string | null>(null);
      const [focused, setFocused] = createSignal(pane.key);
      const g: Group = { key: pane.key, panes, setPanes, name, setName, focused, setFocused };
      setGroups((list) => [...list, g]);
      setActiveGroup(g.key);
    }
    showPanel("terminal");
  });
  return pane;
}

/** Ouvre le profil donné (ou celui par défaut) dans un nouvel onglet. */
export async function openProfile(profile?: ShellProfile | null, split = false) {
  const p = profile === undefined ? await defaultProfile() : profile;
  return openTerminal(p ? { title: p.name, shell: { program: p.program, args: p.args } } : {}, split);
}

export function closePane(pane: Pane) {
  const g = groups().find((x) => x.panes().includes(pane));
  if (!g) return;
  const i = g.panes().indexOf(pane);
  const rest = g.panes().filter((p) => p !== pane);
  if (rest.length) {
    const wasFocused = g.focused() === pane.key;
    batch(() => {
      g.setPanes(rest);
      if (wasFocused) g.setFocused(rest[Math.max(0, i - 1)].key);
    });
  } else closeGroup(g);
}

export function closeGroup(g: Group) {
  const list = groups();
  const i = list.indexOf(g);
  const next = list.filter((x) => x !== g);
  batch(() => {
    setGroups(next);
    if (activeGroup() === g.key) setActiveGroup(next[Math.min(i, next.length - 1)]?.key ?? null);
    if (next.length === 0 && panelTab() === "terminal") setTerminalVisible(false);
  });
}

// ── Recherche ──────────────────────────────────────────────────────────────

export interface Searcher {
  find: (query: string, backwards: boolean) => boolean;
  clear: () => void;
  focus: () => void;
}

/** Recherche de chaque panneau, enregistrée par la vue xterm. */
export const searchers = new Map<number, Searcher>();
export const [searchOpen, setSearchOpen] = createSignal(false);
