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
  /** Script de l'adaptateur fourni par une extension VS Code (lancé avec `commands`). */
  extension?: {
    id: string;
    /** Chemin dans l'extension (« .exe » essayé en plus sous Windows). */
    file: string;
    setting: "debug.php.adapterPath" | "debug.node.adapterPath" | "debug.rust.adapterPath";
    /** Adaptateur serveur TCP, relié par NODE_BRIDGE : js-debug (dans le relais) ou exécutable qui se connecte au relais. */
    bridge?: "jsdebug" | "listen";
    /** Arguments de l'exécutable en mode « listen » ; {port} : port du relais. */
    serverArgs?: string[];
  };
  /** Compilation avant de lancer le fichier actif (le programme est alors le binaire produit). */
  build?: "cargo";
  /** Adaptateur fourni par un serveur de langage (java-debug dans JDT LS) ; `commands` : le relais TCP. */
  server?: "jdtls";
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
      name: "Atlas",
      program,
      cwd,
      console: "internalConsole",
      justMyCode: true,
    }),
  },
  php: {
    type: "php",
    commands: ["node"],
    args: [],
    install: "Installez l'extension « PHP Debug » (xdebug.php-debug) dans VS Code, ou indiquez le chemin de phpDebug.js dans le réglage « Adaptateur PHP (Xdebug) ». PHP doit charger Xdebug 3.",
    extension: { id: "xdebug.php-debug", file: "out/phpDebug.js", setting: "debug.php.adapterPath" },
    launch: (program, cwd) => ({
      type: "php",
      request: "launch",
      name: "Atlas",
      program,
      cwd,
      // port 0 : l'adaptateur choisit un port libre et remplace ${port} par celui-ci.
      port: 0,
      runtimeArgs: ["-dxdebug.mode=debug", "-dxdebug.start_with_request=yes"],
      env: { XDEBUG_CONFIG: "client_port=${port}" },
    }),
  },
};

const NODE: Adapter = {
  type: "pwa-node",
  commands: ["node"],
  args: [],
  install:
    "Téléchargez js-debug-dap (github.com/microsoft/vscode-js-debug, page Releases), décompressez-le dans ~/.atlas/adapters (dossier js-debug), ou indiquez le chemin de src/dapDebugServer.js dans le réglage « Adaptateur Node.js (js-debug) ».",
  extension: { id: "js-debug", file: "src/dapDebugServer.js", setting: "debug.node.adapterPath", bridge: "jsdebug" },
  launch: (program, cwd) => ({
    type: "pwa-node",
    request: "launch",
    name: "Atlas",
    program,
    cwd,
    console: "internalConsole",
    sourceMaps: true,
    skipFiles: ["<node_internals>/**"],
  }),
};

const RUST: Adapter = {
  type: "lldb",
  commands: ["node"],
  args: [],
  install: "Installez l'extension « CodeLLDB » (vadimcn.vscode-lldb) dans VS Code, ou indiquez le chemin de adapter/codelldb dans le réglage « Adaptateur Rust (CodeLLDB) ». Node.js sert de relais.",
  extension: { id: "vadimcn.vscode-lldb", file: "adapter/codelldb", setting: "debug.rust.adapterPath", bridge: "listen", serverArgs: ["--connect", "{port}"] },
  build: "cargo",
  // terminal « console » : la sortie du programme va dans la console de débogage.
  launch: (program, cwd) => ({ type: "lldb", request: "launch", name: "Atlas", program, cwd, args: [], sourceLanguages: ["rust"], terminal: "console" }),
};

/** Java : java-debug dans JDT LS ouvre un port DAP, relayé par Node (ou Python). */
const JAVA: Adapter = {
  type: "java",
  commands: ["node", "python", "python3", "py"],
  args: [],
  install: "Node.js ou Python relie Atlas au débogueur Java : installez l'un des deux.",
  server: "jdtls",
  launch: (_program, cwd) => ({ type: "java", request: "launch", name: "Atlas", cwd, console: "internalConsole", stepFilters: { skipClasses: ["$JDK"], skipSynthetics: true } }),
};

for (const ext of ["js", "mjs", "cjs", "ts", "mts", "cts"]) ADAPTERS[ext] = NODE;
for (const ext of ["java", "kt"]) ADAPTERS[ext] = JAVA;
ADAPTERS.rs = RUST;

/** Relais stdio ↔ TCP en Node, pour les adaptateurs serveurs (argv : mode, puis ses arguments). */
export const NODE_BRIDGE = String.raw`const net = require("net");
const { spawn } = require("child_process");
const [mode, ...rest] = process.argv.slice(1);
// Messages de l'adaptateur recopiés un à un, pour pouvoir glisser entre eux la sortie du programme.
const pipe = (s) => {
  process.stdin.pipe(s);
  let pending = Buffer.alloc(0);
  s.on("data", (d) => {
    pending = Buffer.concat([pending, d]);
    for (;;) {
      const head = pending.indexOf("\r\n\r\n");
      if (head < 0) return;
      const m = /Content-Length:\s*(\d+)/i.exec(pending.subarray(0, head).toString());
      const end = head + 4 + Number(m ? m[1] : 0);
      if (pending.length < end) return;
      process.stdout.write(pending.subarray(0, end));
      pending = pending.subarray(end);
    }
  });
  s.on("close", () => process.exit(0));
  s.on("error", () => process.exit(1));
};
// Sortie de l'adaptateur (et du programme, que CodeLLDB laisse hériter de la sienne sous Windows)
// envoyée à la console de débogage sous forme d'événements « output ».
const output = (category) => (text) => {
  const body = Buffer.from(JSON.stringify({ seq: 0, type: "event", event: "output", body: { category, output: text } }));
  process.stdout.write(Buffer.concat([Buffer.from("Content-Length: " + body.length + "\r\n\r\n"), body]));
};
process.stdin.on("end", () => process.exit(0));
if (mode === "listen") {
  const srv = net.createServer((s) => { srv.close(); pipe(s); });
  srv.listen(0, "127.0.0.1", () => {
    const port = String(srv.address().port);
    const child = spawn(rest[0], rest.slice(1).map((a) => (a === "{port}" ? port : a)), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    child.stdout.setEncoding("utf8").on("data", output("stdout"));
    child.stderr.setEncoding("utf8").on("data", output("stderr"));
    child.on("error", () => process.exit(1));
    child.on("exit", (c) => process.exit(c == null ? 1 : c));
  });
} else {
  const port = Number(mode === "jsdebug" ? rest[1] : rest[0]);
  if (mode === "jsdebug") {
    console.log = console.info = console.debug = (...a) => process.stderr.write(a.join(" ") + "\n");
    process.argv = [process.argv[0], rest[0], String(port), "127.0.0.1"];
    require(rest[0]);
  }
  const t0 = Date.now();
  const go = () => {
    const s = net.connect(port, "127.0.0.1");
    s.once("connect", () => pipe(s));
    s.once("error", () => {
      s.destroy();
      if (Date.now() - t0 > 15000) process.exit(1);
      else setTimeout(go, 100);
    });
  };
  go();
}
`;

/** Nom du binaire d'un Cargo.toml : premier [[bin]], sinon le paquet. */
export function cargoBinary(toml: string): string | undefined {
  let section = "";
  let pkg: string | undefined;
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const head = /^\[\[?([\w.-]+)\]\]?$/.exec(line);
    if (head) {
      section = head[1];
      continue;
    }
    const m = /^name\s*=\s*"([^"]+)"/.exec(line);
    if (!m) continue;
    if (section === "bin") return m[1];
    if (section === "package") pkg ??= m[1];
  }
  return pkg;
}

/** Dossier le plus récent d'une extension (`id-1.2.3`) parmi `names`. */
export function latestExtension(names: readonly string[], id: string): string | undefined {
  const version = (n: string) => n.slice(id.length + 1).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  return names
    .filter((n) => n.toLowerCase().startsWith(`${id}-`) && /^\d/.test(n.slice(id.length + 1)))
    .sort((a, b) => {
      const va = version(a), vb = version(b);
      for (let i = 0; i < Math.max(va.length, vb.length); i++) if ((va[i] ?? 0) !== (vb[i] ?? 0)) return (vb[i] ?? 0) - (va[i] ?? 0);
      return 0;
    })[0];
}

/** Chemin Windows (lecteur) en séparateurs natifs : java-debug ne reconnaît pas « C:/… ». */
export function nativePath(path: string): string {
  return /^[a-z]:[\\/]/i.test(path) ? path.replace(/\//g, "\\") : path;
}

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
const TYPE_ALIASES: Record<string, string> = { java: "java", python: "py", debugpy: "py", php: "php", node: "js", "pwa-node": "js", lldb: "rs", codelldb: "rs" };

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

/** Arguments du relais stdio ↔ TCP vers le port DAP de java-debug, selon l'exécutable trouvé. */
export function relayArgs(command: string, port: number): string[] {
  return /(^|[\\/])node(\.exe)?$/i.test(command) ? ["-e", NODE_BRIDGE, "connect", String(port)] : ["-c", TCP_BRIDGE, "127.0.0.1", String(port)];
}

export interface JavaMain {
  mainClass: string;
  projectName?: string;
  filePath?: string;
}

/** Classe principale à lancer : celle du fichier actif, sinon la seule du projet ; null s'il faut choisir. */
export function pickMainClass(mains: readonly JavaMain[], file: string): JavaMain | null {
  const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
  return mains.find((m) => m.filePath && norm(m.filePath) === norm(file)) ?? (mains.length === 1 ? mains[0] : null);
}

/** Requête `launch` de java-debug : classe principale, classpath résolu, puis les champs de launch.json. */
export function javaLaunchRequest(main: JavaMain, classpath: [string[], string[]] | null, cwd: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const base = JAVA.launch("", cwd);
  const request: Record<string, unknown> = { ...base, mainClass: main.mainClass, projectName: main.projectName, modulePaths: classpath?.[0] ?? [], classPaths: classpath?.[1] ?? [], ...extra };
  // java-debug attend args et vmArgs en une chaîne ; launch.json peut donner des listes.
  for (const key of ["args", "vmArgs"]) if (Array.isArray(request[key])) request[key] = (request[key] as unknown[]).map((a) => (/\s/.test(String(a)) ? `"${a}"` : String(a))).join(" ");
  return request;
}

/** Hôte et port d'une configuration « attach » qui se connecte à un serveur debugpy. */
export function connectTarget(body: Record<string, unknown>): [string, number] | null {
  const c = body.connect as { host?: unknown; port?: unknown } | undefined;
  const port = Number(c?.port ?? body.port);
  if (!Number.isInteger(port) || port <= 0) return null;
  const host = typeof c?.host === "string" ? c.host : typeof body.host === "string" ? body.host : "127.0.0.1";
  return [host === "localhost" ? "127.0.0.1" : host, port];
}

/** launch.json proposé à la création, d'après le langage du fichier actif. */
export type TemplateLanguage = "python" | "php" | "node" | "rust" | "java";

export function launchTemplate(language: TemplateLanguage = "python"): string {
  if (language === "php") return PHP_TEMPLATE;
  if (language === "node") return NODE_TEMPLATE;
  if (language === "rust") return RUST_TEMPLATE;
  if (language === "java") return JAVA_TEMPLATE;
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

const PHP_TEMPLATE = `{
  // Configurations de débogage PHP (Xdebug 3 + extension PHP Debug). Variables : \${workspaceFolder}, \${file}, \${env:NOM}…
  "version": "0.2.0",
  "configurations": [
    {
      // Attend les connexions de Xdebug : requêtes web, commandes artisan, tests…
      // (xdebug.mode=debug et xdebug.start_with_request=yes, ou le cookie XDEBUG_SESSION).
      "name": "PHP : écouter Xdebug (port 9003)",
      "type": "php",
      "request": "launch",
      "port": 9003
    },
    {
      "name": "PHP : fichier actif",
      "type": "php",
      "request": "launch",
      "program": "\${file}",
      "cwd": "\${fileDirname}",
      "port": 0,
      "runtimeArgs": ["-dxdebug.mode=debug", "-dxdebug.start_with_request=yes"],
      "env": { "XDEBUG_CONFIG": "client_port=\${port}" }
    },
    {
      // Serveur de développement Laravel (comme php artisan serve) sur http://127.0.0.1:8000.
      "name": "Laravel : serveur de développement",
      "type": "php",
      "request": "launch",
      "cwd": "\${workspaceFolder}",
      "port": 9003,
      "runtimeArgs": [
        "-dxdebug.mode=debug",
        "-dxdebug.start_with_request=yes",
        "-S", "127.0.0.1:8000",
        "-t", "public",
        "vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php"
      ],
      "program": ""
    },
    {
      // Laravel Sail ou Docker : Xdebug du conteneur se connecte à host.docker.internal:9003.
      // Clé : chemin dans le conteneur ; valeur : chemin local.
      "name": "Laravel (Docker / Sail) : écouter Xdebug",
      "type": "php",
      "request": "launch",
      "port": 9003,
      "hostname": "0.0.0.0",
      "pathMappings": { "/var/www/html": "\${workspaceFolder}" }
    }
  ]
}
`;

const NODE_TEMPLATE = `{
  // Configurations de débogage Node.js / TypeScript (adaptateur js-debug). Variables : \${workspaceFolder}, \${file}, \${env:NOM}…
  "version": "0.2.0",
  "configurations": [
    {
      // Node 23+ exécute directement le TypeScript ; sinon : "runtimeArgs": ["--import", "tsx"].
      "name": "Node : fichier actif",
      "type": "node",
      "request": "launch",
      "program": "\${file}",
      "args": [],
      "env": {}
    },
    {
      "name": "Node : script npm « dev »",
      "type": "node",
      "request": "launch",
      "runtimeExecutable": "npm",
      "runtimeArgs": ["run", "dev"]
    },
    {
      // Programme lancé avec node --inspect (port 9229 par défaut).
      "name": "Node : attacher (port 9229)",
      "type": "node",
      "request": "attach",
      "port": 9229
    }
  ]
}
`;

const RUST_TEMPLATE = `{
  // Configurations de débogage Rust (adaptateur CodeLLDB). Variables : \${workspaceFolder}, \${file}, \${env:NOM}…
  "version": "0.2.0",
  "configurations": [
    {
      // "cargo" : commande lancée avant le débogage ; "program" : binaire produit (.exe sous Windows).
      "name": "Rust : binaire du projet",
      "type": "lldb",
      "request": "launch",
      "cargo": { "args": ["build"] },
      "program": "\${workspaceFolder}/target/debug/\${workspaceFolderBasename}",
      "args": [],
      "cwd": "\${workspaceFolder}"
    }
  ]
}
`;

const JAVA_TEMPLATE = `{
  // Configurations de débogage Java (java-debug dans Eclipse JDT LS). Variables : \${workspaceFolder}, \${file}, \${env:NOM}…
  "version": "0.2.0",
  "configurations": [
    {
      // Sans "mainClass" : la classe du fichier actif, ou la seule classe main du projet.
      "name": "Java : application",
      "type": "java",
      "request": "launch",
      "mainClass": "",
      "args": [],
      "vmArgs": [],
      "env": {}
    },
    {
      "name": "Spring Boot : profil dev",
      "type": "java",
      "request": "launch",
      "mainClass": "",
      "args": ["--spring.profiles.active=dev"]
    },
    {
      // Programme lancé avec -agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=*:5005
      // (mvn spring-boot:run -Dspring-boot.run.jvmArguments=..., Tomcat, WildFly, conteneur…).
      "name": "Java : attacher (port 5005)",
      "type": "java",
      "request": "attach",
      "hostName": "127.0.0.1",
      "port": 5005
    }
  ]
}
`;

/** Expression sous le curseur pour le survol : nom pointé (a.b.c), $var en PHP, this/self compris. */
export function hoverExpression(line: string, at: number): { expression: string; from: number; to: number } | null {
  const word = /[\w$]/;
  if (!word.test(line[at] ?? "")) return null;
  let to = at;
  while (to < line.length && word.test(line[to])) to++;
  let from = at;
  while (from > 0 && (word.test(line[from - 1]) || line[from - 1] === "." || (line[from - 1] === ">" && line[from - 2] === "-"))) {
    from -= line[from - 1] === ">" ? 2 : 1;
  }
  while (line[from] === "." || line[from] === "-") from++;
  const expression = line.slice(from, to);
  if (!expression || /^\d/.test(expression)) return null;
  const KEYWORDS = new Set(["if", "else", "for", "while", "return", "def", "class", "function", "const", "let", "var", "import", "from", "in", "not", "and", "or", "fn", "pub", "use", "mut", "true", "false", "None", "null", "True", "False"]);
  return KEYWORDS.has(expression) ? null : { expression, from, to };
}
