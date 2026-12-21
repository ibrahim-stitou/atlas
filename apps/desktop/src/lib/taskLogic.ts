// Logique pure des tâches et du terminal : détection, problèmes, liens.

export interface Task {
  label: string;
  /** Origine affichée dans la liste : npm, composer, cargo, artisan, tasks.json, docker compose. */
  source: string;
  command: string;
  /** Dossier d'exécution, absolu ; le workspace s'il est absent. */
  cwd?: string;
  /** run : lancement de l'application (bouton Exécuter). */
  group?: "build" | "test" | "run";
  isDefault?: boolean;
  /** Framework détecté (Next.js, Django…), affiché à côté de l'origine. */
  framework?: string;
}

/** Libellé d'une tâche dans les listes de choix. */
export const taskTitle = (t: Task) => `${t.source}${t.framework ? ` (${t.framework})` : ""} : ${t.label}`;

export interface TaskProblem {
  /** Tel qu'écrit dans la sortie : relatif ou absolu. */
  file: string;
  line: number;
  column: number;
  severity: "error" | "warning";
  message: string;
  source: string;
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;

export const stripAnsi = (s: string) => s.replace(ANSI, "");

// ── Détection ──────────────────────────────────────────────────────────────

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

/** Gestionnaire de paquets d'après le fichier de verrouillage présent. */
export function packageManager(files: string[]): PackageManager {
  const has = (n: string) => files.includes(n);
  if (has("pnpm-lock.yaml")) return "pnpm";
  if (has("yarn.lock")) return "yarn";
  if (has("bun.lockb") || has("bun.lock")) return "bun";
  return "npm";
}

const groupOf = (name: string): Task["group"] =>
  /^(build|compile)(:|$)/.test(name) ? "build" : /^test(:|$)/.test(name) ? "test" : /^(dev|start|serve|develop|start:dev|serve:dev)$/.test(name) ? "run" : undefined;

export function npmTasks(packageJson: string, pm: PackageManager): Task[] {
  let scripts: Record<string, unknown> = {};
  try {
    scripts = JSON.parse(packageJson).scripts ?? {};
  } catch {
    return [];
  }
  return Object.entries(scripts)
    .filter(([, v]) => typeof v === "string")
    .map(([name]) => ({ label: name, source: pm, command: `${pm} run ${name}`, group: groupOf(name) }));
}

export function composerTasks(composerJson: string): Task[] {
  let scripts: Record<string, unknown> = {};
  try {
    scripts = JSON.parse(composerJson).scripts ?? {};
  } catch {
    return [];
  }
  return Object.keys(scripts)
    .filter((name) => !/^(pre|post)-/.test(name))
    .map((name) => ({ label: name, source: "composer", command: `composer run-script ${name}`, group: groupOf(name) }));
}

export function cargoTasks(): Task[] {
  return [
    { label: "build", source: "cargo", command: "cargo build", group: "build", isDefault: true },
    { label: "check", source: "cargo", command: "cargo check", group: "build" },
    { label: "clippy", source: "cargo", command: "cargo clippy --all-targets" },
    { label: "test", source: "cargo", command: "cargo test", group: "test" },
    { label: "run", source: "cargo", command: "cargo run", group: "run" },
  ];
}

export function artisanTasks(): Task[] {
  return [
    { label: "serve", source: "artisan", command: "php artisan serve", group: "run" },
    { label: "test", source: "artisan", command: "php artisan test", group: "test" },
    { label: "migrate", source: "artisan", command: "php artisan migrate" },
    { label: "route:list", source: "artisan", command: "php artisan route:list" },
    { label: "optimize:clear", source: "artisan", command: "php artisan optimize:clear" },
    { label: "queue:work", source: "artisan", command: "php artisan queue:work" },
  ];
}

// ── Java : Maven et Gradle ─────────────────────────────────────────────────

/** Commande Maven : le wrapper du projet (mvnw) s'il existe, sinon mvn du PATH. */
export function mavenCommand(names: string[], windows: boolean): string {
  if (windows && names.includes("mvnw.cmd")) return ".\\mvnw.cmd";
  if (!windows && names.includes("mvnw")) return "./mvnw";
  return "mvn";
}

export function gradleCommand(names: string[], windows: boolean): string {
  if (windows && names.includes("gradlew.bat")) return ".\\gradlew.bat";
  if (!windows && names.includes("gradlew")) return "./gradlew";
  return "gradle";
}

/** Projet Spring Boot : plugin Maven ou Gradle de Spring Boot déclaré. */
export const isSpringBoot = (build: string) => /spring-boot-maven-plugin|org\.springframework\.boot/.test(build);

/** Empaquetage war (application Jakarta EE / J2EE déployée sur un serveur). */
export const isWar = (build: string) => /<packaging>\s*war\s*<\/packaging>/.test(build) || /^\s*(id\s*\(?\s*["']war["']|apply plugin:\s*["']war["']|war\b)/m.test(build);

export function mavenTasks(pom: string, mvn: string): Task[] {
  const t = (label: string, goals: string, group?: Task["group"], isDefault = false): Task => ({ label, source: "maven", command: `${mvn} ${goals}`, group, isDefault });
  const out = [
    t("compile", "compile", "build", true),
    t("test", "test", "test"),
    t("package", "package -DskipTests", "build"),
    t("verify", "verify"),
    t("clean install", "clean install"),
    t("clean", "clean"),
    t("dependency:tree", "dependency:tree"),
  ];
  const server = (label: string) => t(label, label, "run");
  if (isSpringBoot(pom)) out.unshift(server("spring-boot:run"));
  if (/jetty-maven-plugin|jetty-ee\d+-maven-plugin/.test(pom)) out.push(server("jetty:run"));
  if (/cargo-maven\d?-plugin/.test(pom)) out.push(server("cargo:run"));
  if (/wildfly-maven-plugin/.test(pom)) out.push(t("wildfly:deploy", "wildfly:deploy"));
  if (/liberty-maven-plugin/.test(pom)) out.push(server("liberty:dev"));
  if (/quarkus-maven-plugin/.test(pom)) out.unshift(server("quarkus:dev"));
  // war sans serveur déclaré : Tomcat téléchargé et lancé par Cargo, sans toucher au pom.xml.
  if (isWar(pom) && !isSpringBoot(pom) && !out.some((x) => x.group === "run")) out.push(tomcatTask(pom, mvn));
  return out;
}

export const CARGO_PLUGIN = "org.codehaus.cargo:cargo-maven3-plugin:1.10.30";
/** Tomcat 10.1 (Jakarta EE, jakarta.*) ou 9.0 (Java EE, javax.*), depuis Maven Central. */
export const TOMCAT = { tomcat10x: "10.1.63", tomcat9x: "9.0.125" } as const;
const quoted = (s: string) => `"${s}"`;

/** Ancienne API javax.servlet (Java EE 8 et avant) sans jakarta.servlet. */
export const usesJavax = (pom: string) => /javax\.servlet/.test(pom) && !/jakarta\.servlet/.test(pom);

export function tomcatTask(pom: string, mvn: string, port = 8080): Task {
  const container = usesJavax(pom) ? "tomcat9x" : "tomcat10x";
  const version = TOMCAT[container];
  const url = `https://repo.maven.apache.org/maven2/org/apache/tomcat/tomcat/${version}/tomcat-${version}.zip`;
  const props = [`-Dcargo.maven.containerId=${container}`, `-Dcargo.maven.containerUrl=${url}`, `-Dcargo.servlet.port=${port}`].map(quoted).join(" ");
  return { label: `Tomcat ${version}`, source: "maven", command: `${mvn} package -DskipTests ${CARGO_PLUGIN}:run ${props}`, group: "run" };
}

/** Configurations du bouton Exécuter, la plus probable d'abord ; la dernière lancée reste en tête. */
export function runTasks(tasks: readonly Task[], last?: string): Task[] {
  const rank = (t: Task) => {
    const i = ["spring-boot:run", "bootRun", "quarkus:dev", "runserver", "server", "phx.server", "watch", "dev", "start:dev", "develop", "serve", "start"].indexOf(t.label);
    return i < 0 ? 10 : i;
  };
  const key = (t: Task) => `${t.source}:${t.label}`;
  return tasks
    .filter((t) => t.group === "run")
    .map((t, i) => ({ t, i }))
    .sort((a, b) => Number(key(b.t) === last) - Number(key(a.t) === last) || rank(a.t) - rank(b.t) || a.i - b.i)
    .map(({ t }) => t);
}

export function gradleTasks(build: string, gradle: string): Task[] {
  const t = (label: string, task: string, group?: Task["group"], isDefault = false): Task => ({ label, source: "gradle", command: `${gradle} ${task}`, group, isDefault });
  const out = [t("build", "build", "build", true), t("test", "test", "test"), t("clean", "clean"), t("assemble", "assemble", "build"), t("dependencies", "dependencies")];
  if (isSpringBoot(build)) out.unshift(t("bootRun", "bootRun", "run"));
  else if (/\bapplication\b/.test(build)) out.unshift(t("run", "run", "run"));
  if (isWar(build)) out.push(t("war", "war", "build"));
  return out;
}

/** JSON avec commentaires et virgules finales, comme les tasks.json de VS Code. */
export function parseJsonc(text: string): unknown {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      out += text.slice(start, i + 1);
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2);
      if (i < 0) break;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

const quoteArg = (a: string) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`);

/** Tâches d'un tasks.json : `${workspaceFolder}` est remplacé par la racine. */
export function tasksJsonTasks(text: string, root: string, source = "tasks.json"): Task[] {
  let data: any;
  try {
    data = parseJsonc(text);
  } catch {
    return [];
  }
  const sub = (s: string) => s.replace(/\$\{workspaceFolder\}|\$\{workspaceRoot\}/g, root);
  const platform = navigatorPlatform();
  const out: Task[] = [];
  for (const raw of Array.isArray(data?.tasks) ? data.tasks : []) {
    const t = { ...raw, ...(raw?.[platform] ?? {}) };
    if (typeof t.command !== "string" || !t.command) continue;
    const args: string[] = Array.isArray(t.args) ? t.args.map((a: unknown) => (typeof a === "string" ? a : String((a as any)?.value ?? ""))) : [];
    const group = typeof t.group === "string" ? t.group : t.group?.kind;
    out.push({
      label: typeof t.label === "string" ? t.label : t.command,
      source,
      command: sub([t.command, ...args.map(quoteArg)].join(" ")),
      cwd: typeof t.options?.cwd === "string" ? sub(t.options.cwd) : undefined,
      group: group === "build" || group === "test" ? group : undefined,
      isDefault: typeof t.group === "object" && t.group?.isDefault === true,
    });
  }
  return out;
}

const navigatorPlatform = () =>
  typeof navigator !== "undefined" && /win/i.test(navigator.platform) ? "windows" : typeof navigator !== "undefined" && /mac/i.test(navigator.platform) ? "osx" : "linux";

/** Noms des services d'un fichier docker compose (clés directes de `services:`). */
export function composeServices(yaml: string): string[] {
  const lines = yaml.split(/\r?\n/);
  const out: string[] = [];
  let inServices = false;
  let indent = -1;
  for (const line of lines) {
    if (/^\s*(#|$)/.test(line)) continue;
    const depth = line.length - line.trimStart().length;
    if (depth === 0) {
      inServices = /^services\s*:/.test(line);
      indent = -1;
      continue;
    }
    if (!inServices) continue;
    if (indent < 0) indent = depth;
    const m = depth === indent && /^\s*["']?([\w.-]+)["']?\s*:/.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

export function composeTasks(file: string, services: string[]): Task[] {
  const base = file === "docker-compose.yml" || file === "compose.yaml" ? "docker compose" : `docker compose -f ${file}`;
  const t = (label: string, command: string): Task => ({ label, source: "docker compose", command: `${base} ${command}` });
  return [
    t("up -d", "up -d"),
    t("up --build -d", "up --build -d"),
    t("down", "down"),
    t("ps", "ps"),
    t("logs -f", "logs -f --tail=200"),
    t("restart", "restart"),
    t("pull", "pull"),
    ...services.flatMap((s) => [t(`logs -f ${s}`, `logs -f --tail=200 ${s}`), t(`restart ${s}`, `restart ${s}`)]),
  ];
}

/** Arguments pour faire exécuter une ligne de commande par un shell, puis quitter. */
export function commandArgs(profileId: string, command: string): string[] {
  switch (profileId) {
    case "pwsh":
    case "powershell":
      return ["-NoLogo", "-NoProfile", "-Command", command];
    case "cmd":
      return ["/d", "/s", "/c", command];
    case "wsl":
      return ["--", "sh", "-lc", command];
    default:
      return ["-lc", command];
  }
}

// ── Problèmes ──────────────────────────────────────────────────────────────

const sev = (s: string): TaskProblem["severity"] => (/warn/i.test(s) ? "warning" : "error");

/** Erreurs et avertissements reconnus dans la sortie d'une tâche (tsc, eslint, rustc, gcc, PHP, Python, pytest…). */
export function parseProblems(output: string): TaskProblem[] {
  // ConPTY remplace des retours à la ligne par des déplacements du curseur : ils séparent aussi les lignes.
  const lines = stripAnsi(output.replace(/\x1b\[\d*(?:;\d*)?[HfEF]/g, "\n")).replace(/\r\n?/g, "\n").split("\n");
  const out: TaskProblem[] = [];
  const add = (p: TaskProblem) => {
    if (!out.some((q) => q.file === p.file && q.line === p.line && q.message === p.message)) out.push(p);
  };
  let eslintFile: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m: RegExpExecArray | null;
    // tsc : src/a.ts(3,5): error TS2322: …
    if ((m = /^\s*(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.*)$/.exec(line))) {
      add({ file: m[1], line: +m[2], column: +m[3], severity: sev(m[4]), message: m[6], source: m[5] });
      continue;
    }
    // tsc --pretty : src/a.ts:3:5 - error TS2322: …
    if ((m = /^\s*(.+?):(\d+):(\d+) - (error|warning) (TS\d+): (.*)$/.exec(line))) {
      add({ file: m[1], line: +m[2], column: +m[3], severity: sev(m[4]), message: m[6], source: m[5] });
      continue;
    }
    // rustc / cargo : error[E0308]: … puis --> src/main.rs:4:5
    if ((m = /^(error|warning)(?:\[(\w+)\])?: (.*)$/.exec(line))) {
      const loc = /^\s*--> (.+?):(\d+):(\d+)$/.exec(lines[i + 1] ?? "");
      if (loc && !/^(warning: .* generated \d+ warnings?|error: could not compile)/.test(line)) {
        add({ file: loc[1], line: +loc[2], column: +loc[3], severity: sev(m[1]), message: m[3], source: m[2] ? `rustc ${m[2]}` : "rustc" });
        i++;
      }
      continue;
    }
    // Maven (javac, kotlinc) : [ERROR] /C:/p/src/A.java:[12,5] cannot find symbol
    if ((m = /^\[(ERROR|WARNING)\]\s+(?:file:\/\/)?(.+?\.(?:java|kt|groovy|scala)):\[(\d+),(\d+)\]\s*(.*)$/.exec(line))) {
      add({ file: m[2].replace(/^\/([A-Za-z]:)/, "$1"), line: +m[3], column: +m[4], severity: sev(m[1]), message: m[5], source: "maven" });
      continue;
    }
    // javac, Gradle : src/A.java:12: error: cannot find symbol
    if ((m = /^\s*(.+?\.java):(\d+): (error|warning): (.*)$/.exec(line))) {
      // La colonne est donnée par le « ^ » deux lignes plus bas.
      const caret = /^(\s*)\^\s*$/.exec(lines[i + 2] ?? "");
      add({ file: m[1], line: +m[2], column: caret ? caret[1].length + 1 : 1, severity: sev(m[3]), message: m[4], source: "javac" });
      continue;
    }
    // Kotlin (Gradle) : e: file:///p/A.kt:12:5 Unresolved reference
    if ((m = /^([ew]): (?:file:\/\/)?(.+?\.kts?):(\d+):(\d+) (.*)$/.exec(line))) {
      add({ file: m[2].replace(/^\/([A-Za-z]:)/, "$1"), line: +m[3], column: +m[4], severity: m[1] === "w" ? "warning" : "error", message: m[5], source: "kotlin" });
      continue;
    }
    // gcc, clang, go, ruff, mypy, eslint unix : fichier:ligne:colonne: error: …
    if ((m = /^\s*([^\s:][^:]*?|[A-Za-z]:[^:]+?):(\d+):(\d+):? (?:(error|warning|note)\b:?\s*)?(.*)$/.exec(line)) && /\.\w+$/.test(m[1])) {
      if (m[4] !== "note" && m[5]) add({ file: m[1], line: +m[2], column: +m[3], severity: sev(m[4] ?? "error"), message: m[5], source: "" });
      continue;
    }
    // PHP : PHP Parse error:  … in /x/a.php on line 12
    if ((m = /(?:PHP )?(Parse error|Fatal error|Warning|Deprecated):\s+(.*) in (.+?) on line (\d+)/.exec(line))) {
      add({ file: m[3], line: +m[4], column: 1, severity: sev(m[1]), message: `${m[1]} : ${m[2]}`, source: "php" });
      continue;
    }
    // Python : File "a.py", line 3 … message sur la dernière ligne de la trace
    if ((m = /^\s*File "(.+?)", line (\d+)/.exec(line))) {
      let j = i + 1;
      while (j < lines.length && /^\s/.test(lines[j])) j++;
      const msg = lines[j] ?? "";
      if (/^\w+(Error|Exception)\b/.test(msg) && !/^\s*File "</.test(line) && !/[\\/]lib[\\/]python|site-packages/.test(m[1])) {
        // Seule la dernière trame du projet est gardée.
        const last = out.length && out[out.length - 1].source === "python" && out[out.length - 1].message === msg;
        if (last) out.pop();
        add({ file: m[1], line: +m[2], column: 1, severity: "error", message: msg, source: "python" });
      }
      continue;
    }
    // pytest : a/test_x.py:12: AssertionError
    if ((m = /^(.+?\.py):(\d+): (\w+(?:Error|Exception))$/.exec(line))) {
      add({ file: m[1], line: +m[2], column: 1, severity: "error", message: m[3], source: "pytest" });
      continue;
    }
    // eslint (style par défaut) : un en-tête de fichier, puis « 12:5  error  message  règle »
    if (/^(?:[A-Za-z]:)?[\\/].+\.\w+$/.test(line.trim()) && !/\s/.test(line.trim())) {
      eslintFile = line.trim();
      continue;
    }
    if (eslintFile && (m = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.*?)(?:\s{2,}([\w@/-]+))?$/.exec(line))) {
      add({ file: eslintFile, line: +m[1], column: +m[2], severity: sev(m[3]), message: m[4], source: m[5] ? `eslint ${m[5]}` : "eslint" });
      continue;
    }
    if (!line.trim()) eslintFile = null;
  }
  return out;
}

// ── Liens du terminal ──────────────────────────────────────────────────────

export interface TermLink {
  start: number;
  end: number;
  kind: "url" | "file";
  text: string;
  path?: string;
  line?: number;
  column?: number;
}

/** Adresses web et chemins de fichiers (avec ligne et colonne éventuelles) d'une ligne du terminal. */
export function findLinks(text: string): TermLink[] {
  const out: TermLink[] = [];
  const taken = (s: number, e: number) => out.some((l) => s < l.end && e > l.start);
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>`]+/g)) {
    const url = m[0].replace(/[.,;:!?)\]}]+$/, "");
    out.push({ start: m.index!, end: m.index! + url.length, kind: "url", text: url });
  }
  const file = /(?:[A-Za-z]:)?[\\/]?(?:[\w.@-]+[\\/])*[\w.@-]+\.[A-Za-z][\w]{0,9}(?:(?::(\d+)(?::(\d+))?)|(?:\((\d+)(?:,(\d+))?\))|(?:", line (\d+)))?/g;
  for (const m of text.matchAll(file)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (taken(start, end)) continue;
    const line = +(m[1] ?? m[3] ?? m[5] ?? 0);
    const column = +(m[2] ?? m[4] ?? 0);
    const path = m[0].replace(/(?::\d+(?::\d+)?|\(\d+(?:,\d+)?\)|", line \d+)$/, "");
    // Sans numéro de ligne, seul un chemin avec un dossier compte : « 1.5s » ou « app.ts » isolés restent du texte.
    if (!line && !/[\\/]/.test(path)) continue;
    if (/^\d+(\.\d+)*$/.test(path.replace(/\.[A-Za-z]\w*$/, ""))) continue;
    out.push({ start, end, kind: "file", text: m[0], path, line: line || undefined, column: column || undefined });
  }
  return out.sort((a, b) => a.start - b.start);
}
