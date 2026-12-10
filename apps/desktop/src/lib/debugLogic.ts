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

// ── Configurations de lancement (launch.json) ─────────────────────────────────

export interface LaunchConfig {
  name: string;
  type: string;
  request: "launch" | "attach";
  [key: string]: unknown;
}

/** Types de launch.json reconnus, par adaptateur. */
const TYPE_ALIASES: Record<string, string> = { python: "py", debugpy: "py" };

export function adapterForType(type: string): Adapter | undefined {
  const ext = TYPE_ALIASES[type];
  return ext ? ADAPTERS[ext] : undefined;
}

/** Configurations d'un launch.json (JSON avec commentaires et virgules finales). */
export function parseLaunchJson(text: string, parse: (t: string) => any): LaunchConfig[] {
  let data: any;
  try {
    data = parse(text);
  } catch {
    return [];
  }
  const list: unknown[] = Array.isArray(data?.configurations) ? data.configurations : [];
  return list.filter(
    (c): c is LaunchConfig =>
      !!c && typeof c === "object" && typeof (c as any).name === "string" && typeof (c as any).type === "string" && ((c as any).request === "launch" || (c as any).request === "attach"),
  );
}

export interface LaunchVars {
  workspaceFolder: string;
  file?: string;
  env?: Record<string, string | undefined>;
}

/** Remplace ${workspaceFolder}, ${file}, ${fileDirname}, ${fileBasename}, ${relativeFile}, ${env:X} partout. */
export function substituteVars<T>(value: T, v: LaunchVars): T {
  const sep = v.workspaceFolder.includes("\\") ? "\\" : "/";
  const file = v.file ?? "";
  const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  const root = v.workspaceFolder;
  const relative = file.toLowerCase().startsWith(root.toLowerCase() + sep) ? file.slice(root.length + 1) : file;
  const known: Record<string, string> = {
    workspaceFolder: root,
    workspaceRoot: root,
    workspaceFolderBasename: root.split(/[\\/]/).pop() ?? "",
    file,
    fileDirname: cut >= 0 ? file.slice(0, cut) : "",
    fileBasename: cut >= 0 ? file.slice(cut + 1) : file,
    fileBasenameNoExtension: (cut >= 0 ? file.slice(cut + 1) : file).replace(/\.[^.]*$/, ""),
    relativeFile: relative,
    pathSeparator: sep,
  };
  const str = (s: string) =>
    s.replace(/\$\{(env:)?([\w.]+)\}/g, (m, env: string | undefined, name: string) => (env ? (v.env?.[name] ?? "") : (known[name] ?? m)));
  const walk = (x: unknown): unknown =>
    typeof x === "string" ? str(x) : Array.isArray(x) ? x.map(walk) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)])) : x;
  return walk(value) as T;
}

/** Pont stdio ↔ TCP : `debugpy --listen` attend le client DAP directement sur son port. */
export const TCP_BRIDGE = `import socket, sys, threading
s = socket.create_connection((sys.argv[1], int(sys.argv[2])))
def up():
    while True:
        d = sys.stdin.buffer.read1(65536)
        if not d:
            break
        s.sendall(d)
    s.shutdown(socket.SHUT_WR)
threading.Thread(target=up, daemon=True).start()
while True:
    d = s.recv(65536)
    if not d:
        break
    sys.stdout.buffer.write(d)
    sys.stdout.buffer.flush()
`;

/** Hôte et port d'une configuration « attach » qui se connecte à un serveur debugpy. */
export function connectTarget(body: Record<string, unknown>): [string, number] | null {
  const c = body.connect as { host?: unknown; port?: unknown } | undefined;
  const port = Number(c?.port ?? body.port);
  if (!Number.isInteger(port) || port <= 0) return null;
  const host = typeof c?.host === "string" ? c.host : typeof body.host === "string" ? body.host : "127.0.0.1";
  return [host === "localhost" ? "127.0.0.1" : host, port];
}

/** launch.json proposé à la création, d'après le langage du fichier actif. */
export function launchTemplate(): string {
  return `{
  // Configurations de débogage (format compatible VS Code). Variables : \${workspaceFolder}, \${file}, \${env:NOM}…
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Python : fichier actif",
      "type": "debugpy",
      "request": "launch",
      "program": "\${file}",
      "args": [],
      "env": {},
      "justMyCode": true
    },
    {
      "name": "Python : module",
      "type": "debugpy",
      "request": "launch",
      "module": "pytest",
      "args": ["-q"]
    },
    {
      "name": "Python : attacher (port 5678)",
      "type": "debugpy",
      "request": "attach",
      "connect": { "host": "127.0.0.1", "port": 5678 },
      // remoteRoot : chemin du projet là où tourne le programme (ex. /app dans un conteneur)
      "pathMappings": [{ "localRoot": "\${workspaceFolder}", "remoteRoot": "\${workspaceFolder}" }]
    }
  ]
}
`;
}
