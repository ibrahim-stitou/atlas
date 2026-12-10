// Logique pure du débogueur (sans DOM ni Tauri) : testée dans logic.test.ts.

/** Ajoute ou retire `line` d'une liste de lignes de points d'arrêt (triée, sans doublon). */
export function toggleLine(lines: readonly number[], line: number): number[] {
  return lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line].sort((a, b) => a - b);
}

export interface Adapter {
  /** Identifiant DAP de l'adaptateur. */
  type: string;
  /** Exécutables à chercher dans le PATH. */
  commands: string[];
  args: string[];
  install: string;
  /** Arguments de la requête `launch` pour exécuter `program`. */
  launch: (program: string, cwd: string) => Record<string, unknown>;
}

export const ADAPTERS: Record<string, Adapter> = {
  py: {
    type: "python",
    commands: ["python", "python3", "py"],
    args: ["-m", "debugpy.adapter"],
    install: "python -m pip install debugpy",
    launch: (program, cwd) => ({
      type: "python",
      request: "launch",
      name: "Lumen",
      program,
      cwd,
      console: "internalConsole",
      justMyCode: true,
    }),
  },
};

/** Adaptateur pour un fichier, d'après son extension. */
export function adapterFor(path: string): Adapter | undefined {
  const ext = path.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() ?? "";
  return ADAPTERS[ext];
}

/** Message d'erreur lisible d'une réponse DAP en échec. */
export function dapError(response: { message?: string; body?: { error?: { format?: string; variables?: Record<string, string> } } }) {
  const e = response.body?.error;
  if (e?.format) return e.format.replace(/\{(\w+)\}/g, (_, k: string) => e.variables?.[k] ?? `{${k}}`);
  return response.message || "erreur de l'adaptateur";
}
