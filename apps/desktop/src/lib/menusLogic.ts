/** Menus de la barre de titre : identifiants de commandes, « - » pour un séparateur. */
export type MenuEntry = string | "-";
export interface MenuDef {
  label: string;
  /** Lettre soulignée, ouverte par Alt+lettre. */
  mnemonic: string;
  entries: MenuEntry[];
}

export const MENUS: MenuDef[] = [
  {
    label: "Fichier",
    mnemonic: "f",
    entries: ["file.new", "file.newFolder", "-", "file.open", "file.recent", "git.clone", "file.quickOpen", "-", "file.save", "file.saveAll", "file.reopen", "-", "file.compareWith", "file.localHistory", "file.toggleReadOnly", "-", "settings.open", "keyboard.edit", "settings.colorTheme", "-", "file.close", "file.closeAll", "app.quit"],
  },
  {
    label: "Édition",
    mnemonic: "d",
    entries: ["edit.undo", "edit.redo", "-", "editor.find", "view.search", "-", "editor.format", "editor.rename", "editor.organizeImports", "-", "text.sort", "text.unique", "text.upper", "text.lower"],
  },
  {
    label: "Affichage",
    mnemonic: "a",
    entries: ["palette", "-", "view.explorer", "view.search", "view.git", "view.debug", "view.tests", "view.outline", "-", "view.problems", "view.output", "view.terminal", "view.ports", "view.todos", "-", "view.sidebar", "view.claude", "view.split", "view.markdownPreview", "view.zen", "view.fullscreen", "-", "view.zoomIn", "view.zoomOut", "view.zoomReset", "editor.wordWrap"],
  },
  {
    label: "Atteindre",
    mnemonic: "t",
    entries: ["file.quickOpen", "editor.goToLine", "editor.symbols", "go.workspaceSymbol", "-", "editor.definition", "editor.typeDefinition", "editor.implementation", "editor.references", "-", "go.back", "go.forward", "-", "bookmarks.toggle", "bookmarks.next", "bookmarks.previous"],
  },
  {
    label: "Exécuter",
    mnemonic: "x",
    entries: ["run.project", "run.stop", "run.pick", "-", "debug.start", "debug.restart", "debug.stop", "-", "debug.toggleBreakpoint", "debug.conditionalBreakpoint", "debug.logpoint", "-", "tasks.run", "tasks.build", "tasks.test", "tasks.rerun", "-", "tests.runAll", "tests.coverage"],
  },
  {
    label: "Terminal",
    mnemonic: "r",
    entries: ["terminal.new", "terminal.split", "terminal.profile", "terminal.rename", "-", "tasks.run"],
  },
  {
    label: "Aide",
    mnemonic: "i",
    entries: ["help.start", "help.keys", "help.perf", "-", "app.checkForUpdates", "app.reportIssue", "-", "app.about"],
  },
];

/** Libellé de menu tiré du titre de la commande : sans le préfixe « Catégorie : ». */
export function menuLabel(title: string): string {
  // « Catégorie : … » en français, « Category: … » une fois traduit.
  const m = /^[^:]{1,30}? ?: /.exec(title);
  const rest = m ? title.slice(m[0].length) : title;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

export interface ResolvedItem {
  id: string;
  label: string;
  keys?: string;
}

/** Remplace les identifiants par les commandes connues ; ni séparateur en tête, en fin ou doublé. */
export function resolveMenu(entries: MenuEntry[], lookup: (id: string) => { title: string; keys?: string } | undefined): (ResolvedItem | "-")[] {
  const out: (ResolvedItem | "-")[] = [];
  for (const e of entries) {
    if (e === "-") {
      if (out.length && out[out.length - 1] !== "-") out.push("-");
      continue;
    }
    const c = lookup(e);
    if (c) out.push({ id: e, label: menuLabel(c.title), keys: c.keys });
  }
  while (out[out.length - 1] === "-") out.pop();
  return out;
}

/** Menu voisin (flèches gauche et droite), en boucle. */
export const neighbourMenu = (index: number, delta: number, count: number) => (index + delta + count) % count;
