// Fichiers de mémoire que Claude Code lit au démarrage d'une session : consignes du projet
// (CLAUDE.md), consignes personnelles (CLAUDE.local.md, ~/.claude/CLAUDE.md) et notes que
// Claude garde lui-même pour le projet (mémoire automatique, MEMORY.md).

export interface MemoryFile {
  id: "project" | "projectDir" | "local" | "user" | "auto";
  label: string;
  detail: string;
  path: string;
  /** Dossiers à créer (du plus haut au plus bas) avant d'écrire le fichier. */
  dirs: string[];
  template: string;
  /** Proposé seulement s'il existe déjà (emplacement secondaire). */
  onlyIfExists?: boolean;
}

const sepOf = (p: string) => (p.includes("\\") ? "\\" : "/");
const join = (dir: string, ...parts: string[]) => {
  const sep = sepOf(dir);
  return [dir.replace(/[\\/]+$/, ""), ...parts].join(sep);
};

/** Nom du dossier de Claude Code pour un projet (comme `project_dir_name` côté Rust). */
export const projectSlug = (workspace: string) => workspace.replace(/[^a-zA-Z0-9]/g, "-");

export function memoryFiles(workspace: string, home: string): MemoryFile[] {
  const name = workspace.split(/[\\/]/).filter(Boolean).pop() ?? "Projet";
  const claudeHome = join(home, ".claude");
  const autoDir = join(claudeHome, "projects", projectSlug(workspace), "memory");
  return [
    {
      id: "project",
      label: "CLAUDE.md du projet",
      detail: "Consignes partagées avec l'équipe (versionné) : commandes, conventions, pièges",
      path: join(workspace, "CLAUDE.md"),
      dirs: [],
      template: `# ${name}\n\n<!-- Consignes pour Claude Code : commandes de build et de test, conventions, architecture, pièges du projet. -->\n`,
    },
    {
      id: "projectDir",
      label: ".claude/CLAUDE.md du projet",
      detail: "Autre emplacement des consignes du projet",
      path: join(workspace, ".claude", "CLAUDE.md"),
      dirs: [join(workspace, ".claude")],
      template: "",
      onlyIfExists: true,
    },
    {
      id: "local",
      label: "CLAUDE.local.md",
      detail: "Consignes personnelles pour ce projet (à garder hors du dépôt)",
      path: join(workspace, "CLAUDE.local.md"),
      dirs: [],
      template: "# Consignes personnelles\n\n<!-- Lues par Claude Code dans ce projet seulement. Ajoutez CLAUDE.local.md au .gitignore. -->\n",
    },
    {
      id: "user",
      label: "CLAUDE.md personnel",
      detail: "Vos consignes pour tous les projets (~/.claude/CLAUDE.md)",
      path: join(claudeHome, "CLAUDE.md"),
      dirs: [claudeHome],
      template: "# Mes consignes\n\n<!-- Lues par Claude Code dans tous vos projets : langue, style, outils préférés. -->\n",
    },
    {
      id: "auto",
      label: "Mémoire automatique du projet",
      detail: "Notes que Claude garde lui-même entre les sessions (MEMORY.md)",
      path: join(autoDir, "MEMORY.md"),
      dirs: [claudeHome, join(claudeHome, "projects"), join(claudeHome, "projects", projectSlug(workspace)), autoDir],
      template: "",
      onlyIfExists: true,
    },
  ];
}
