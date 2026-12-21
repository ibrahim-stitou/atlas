// Détection des frameworks et de leurs configurations de lancement : Python (Django, Flask, FastAPI),
// Ruby (Rails, Rack), .NET, Flutter et Dart, Go, Elixir (Phoenix), Deno, Swift, CMake, Make, sbt, Zig,
// Symfony, et le nom du framework JavaScript (Next.js, Nuxt…) pour les scripts npm.
import { parseJsonc } from "./taskLogic";
import type { Task } from "./taskLogic";

/** Ce que la détection sait du dossier : noms à la racine et contenu des fichiers utiles. */
export interface ProjectSnapshot {
  files: string[];
  dirs: string[];
  /** Contenu des fichiers lus, par chemin relatif avec des « / ». */
  text: Record<string, string>;
  windows: boolean;
}

/** Fichiers à lire à la racine, s'ils existent. */
export const ROOT_FILES = [
  "requirements.txt",
  "pyproject.toml",
  "Pipfile",
  "manage.py",
  "main.py",
  "app.py",
  "wsgi.py",
  "asgi.py",
  "application.py",
  "Gemfile",
  "pubspec.yaml",
  "go.mod",
  "main.go",
  "mix.exs",
  "deno.json",
  "deno.jsonc",
  "Makefile",
  "makefile",
  "GNUmakefile",
  "composer.json",
  "package.json",
];

/** Fichiers à lire dans un sous-dossier, s'il existe. */
export const NESTED_FILES = ["app/main.py", "src/main.py"];

export const isDotnetProject = (name: string) => /\.(cs|fs|vb)proj$/.test(name);
export const isDotnetSolution = (name: string) => /\.slnx?$/.test(name);

const has = (s: ProjectSnapshot, f: string) => s.files.includes(f);
const hasDir = (s: ProjectSnapshot, d: string) => s.dirs.includes(d);
const task = (source: string, label: string, command: string, group?: Task["group"], isDefault = false): Task => ({
  source,
  label,
  command,
  ...(group ? { group } : {}),
  ...(isDefault ? { isDefault } : {}),
});

// ── Python ────────────────────────────────────────────────────────────────

/** Dépendance Python citée dans requirements.txt, pyproject.toml ou Pipfile. */
export function pythonDeps(s: ProjectSnapshot): (name: string) => boolean {
  const all = ["requirements.txt", "pyproject.toml", "Pipfile"].map((f) => s.text[f] ?? "").join("\n").toLowerCase();
  return (name) => new RegExp(`(^|[\\s"'\\[,])${name.replace(/[.-]/g, "[.-]")}([\\s"'=<>~!\\[;,]|$)`, "m").test(all);
}

/** Interpréteur Python du projet : uv ou Poetry s'ils gèrent le projet, l'environnement virtuel, sinon celui du PATH. */
export function pythonCommand(s: ProjectSnapshot): string {
  if (has(s, "uv.lock")) return "uv run python";
  if (has(s, "poetry.lock")) return "poetry run python";
  const venv = [".venv", "venv", "env"].find((d) => hasDir(s, d));
  if (venv) return s.windows ? `.\\${venv}\\Scripts\\python.exe` : `./${venv}/bin/python`;
  return s.windows ? "python" : "python3";
}

/** Module d'entrée (chemin pointé) et variable de l'application créée par `factory(`. */
function pythonApp(s: ProjectSnapshot, files: string[], factory: string): { module: string; app: string } | null {
  for (const f of files) {
    const text = s.text[f];
    if (!text || !text.includes(`${factory}(`)) continue;
    const app = new RegExp(`^(\\w+)\\s*(?::[^=]+)?=\\s*${factory}\\(`, "m").exec(text)?.[1] ?? "app";
    return { module: f.replace(/\.py$/, "").replace(/\//g, "."), app };
  }
  return null;
}

export function pythonTasks(s: ProjectSnapshot): Task[] {
  const isPython = ["requirements.txt", "pyproject.toml", "Pipfile", "manage.py", "main.py", "app.py"].some((f) => has(s, f));
  if (!isPython) return [];
  const py = pythonCommand(s);
  const dep = pythonDeps(s);
  const out: Task[] = [];
  if (has(s, "manage.py")) {
    const m = (label: string, group?: Task["group"]) => task("django", label, `${py} manage.py ${label}`, group);
    out.push(m("runserver", "run"), m("test", "test"), m("migrate"), m("makemigrations"), m("check", "build"), m("shell"), m("createsuperuser"));
  }
  const fastapi = dep("fastapi") ? pythonApp(s, ["main.py", "app.py", "app/main.py", "src/main.py", "asgi.py"], "FastAPI") : null;
  if (fastapi) out.push(task("fastapi", "dev", `${py} -m uvicorn ${fastapi.module}:${fastapi.app} --reload`, "run"));
  const flask = dep("flask") ? pythonApp(s, ["app.py", "wsgi.py", "application.py", "main.py", "app/main.py"], "Flask") : null;
  if (flask) out.push(task("flask", "run", `${py} -m flask --app ${flask.module}:${flask.app} run --debug`, "run"));
  if (!out.some((t) => t.group === "run") && has(s, "main.py")) out.push(task("python", "main.py", `${py} main.py`, "run"));
  if (dep("pytest") || has(s, "pytest.ini") || has(s, "conftest.py")) out.push(task("python", "pytest", `${py} -m pytest`, "test"));
  if (has(s, "uv.lock")) out.push(task("python", "uv sync", "uv sync"));
  else if (has(s, "poetry.lock")) out.push(task("python", "poetry install", "poetry install"));
  else if (has(s, "requirements.txt")) out.push(task("python", "pip install", `${py} -m pip install -r requirements.txt`));
  return out;
}

// ── Ruby ──────────────────────────────────────────────────────────────────

const gem = (gemfile: string, name: string) => new RegExp(`^\\s*gem\\s+["']${name}["']`, "m").test(gemfile);

export function rubyTasks(s: ProjectSnapshot): Task[] {
  const gemfile = s.text["Gemfile"];
  if (gemfile === undefined) return [];
  const out: Task[] = [];
  if (gem(gemfile, "rails") && hasDir(s, "bin")) {
    const rails = s.windows ? "ruby bin/rails" : "bin/rails";
    const r = (label: string, group?: Task["group"]) => task("rails", label, `${rails} ${label}`, group);
    out.push(r("server", "run"), gem(gemfile, "rspec-rails") ? task("rails", "rspec", "bundle exec rspec", "test") : r("test", "test"));
    out.push(r("db:migrate"), r("db:seed"), r("routes"), r("console"));
  } else {
    if (has(s, "config.ru")) out.push(task("ruby", "rackup", "bundle exec rackup", "run"));
    if (gem(gemfile, "rspec")) out.push(task("ruby", "rspec", "bundle exec rspec", "test"));
    if (has(s, "Rakefile")) out.push(task("ruby", "rake", "bundle exec rake"));
  }
  out.push(task("ruby", "bundle install", "bundle install"));
  return out;
}

// ── .NET ──────────────────────────────────────────────────────────────────

export interface DotnetProject {
  /** Chemin relatif avec des « / ». */
  path: string;
  text: string;
}

/** Projet lançable : SDK web ou worker, ou sortie exécutable. Les projets de test ne le sont pas. */
export const isRunnableDotnet = (text: string) =>
  !/Microsoft\.NET\.Test\.Sdk/.test(text) && (/Sdk="Microsoft\.NET\.Sdk\.(Web|Worker|BlazorWebAssembly)/.test(text) || /<OutputType>\s*(Win)?Exe\s*</i.test(text));

export function dotnetTasks(s: ProjectSnapshot, projects: DotnetProject[]): Task[] {
  const solution = s.files.find(isDotnetSolution);
  const rootProject = projects.find((p) => !p.path.includes("/"));
  if (!solution && !rootProject) return [];
  const target = rootProject ? "" : ` ${solution}`;
  const out: Task[] = [];
  const runnable = rootProject ? (isRunnableDotnet(rootProject.text) ? [rootProject] : []) : projects.filter((p) => isRunnableDotnet(p.text));
  for (const p of runnable) {
    const name = p.path.split("/").pop()!.replace(/\.\w+proj$/, "");
    const suffix = rootProject ? "" : ` ${name}`;
    const project = rootProject ? "" : ` --project ${s.windows ? p.path.replace(/\//g, "\\") : p.path}`;
    out.push(task("dotnet", `watch${suffix}`, `dotnet watch${project} run`, "run"), task("dotnet", `run${suffix}`, `dotnet run${project}`, "run"));
  }
  out.push(task("dotnet", "build", `dotnet build${target}`, "build", true), task("dotnet", "test", `dotnet test${target}`, "test"));
  out.push(task("dotnet", "restore", `dotnet restore${target}`), task("dotnet", "clean", `dotnet clean${target}`));
  return out;
}

// ── Flutter et Dart ───────────────────────────────────────────────────────

export const isFlutter = (pubspec: string) => /^\s+flutter:\s*\n\s+sdk:\s*flutter/m.test(pubspec);

export function dartTasks(s: ProjectSnapshot): Task[] {
  const pubspec = s.text["pubspec.yaml"];
  if (pubspec === undefined) return [];
  if (isFlutter(pubspec))
    return [
      task("flutter", "run", "flutter run", "run"),
      task("flutter", "test", "flutter test", "test"),
      task("flutter", "analyze", "flutter analyze", "build"),
      task("flutter", "pub get", "flutter pub get"),
      task("flutter", "devices", "flutter devices"),
      task("flutter", "clean", "flutter clean"),
    ];
  const out: Task[] = [];
  if (hasDir(s, "bin")) out.push(task("dart", "run", "dart run", "run"));
  out.push(task("dart", "test", "dart test", "test"), task("dart", "analyze", "dart analyze", "build"), task("dart", "pub get", "dart pub get"));
  return out;
}

// ── Go, Elixir, Swift, CMake, sbt, Zig ────────────────────────────────────

export function goTasks(s: ProjectSnapshot): Task[] {
  if (!has(s, "go.mod")) return [];
  const out: Task[] = [];
  if (/^package\s+main\b/m.test(s.text["main.go"] ?? "")) out.push(task("go", "run", "go run .", "run"));
  out.push(task("go", "build", "go build ./...", "build", true), task("go", "test", "go test ./...", "test"), task("go", "vet", "go vet ./..."), task("go", "mod tidy", "go mod tidy"));
  return out;
}

export function mixTasks(s: ProjectSnapshot): Task[] {
  const mix = s.text["mix.exs"];
  if (mix === undefined) return [];
  const phoenix = /\{\s*:phoenix\s*,/.test(mix);
  const out = [phoenix ? task("phoenix", "phx.server", "mix phx.server", "run") : task("mix", "iex -S mix", "iex -S mix", "run")];
  out.push(task("mix", "test", "mix test", "test"), task("mix", "compile", "mix compile", "build", true), task("mix", "deps.get", "mix deps.get"));
  if (phoenix) out.push(task("phoenix", "ecto.migrate", "mix ecto.migrate"), task("phoenix", "phx.routes", "mix phx.routes"));
  return out;
}

export function swiftTasks(s: ProjectSnapshot): Task[] {
  if (!has(s, "Package.swift")) return [];
  return [task("swift", "run", "swift run", "run"), task("swift", "build", "swift build", "build", true), task("swift", "test", "swift test", "test")];
}

export function cmakeTasks(s: ProjectSnapshot): Task[] {
  if (!has(s, "CMakeLists.txt")) return [];
  return [
    task("cmake", "configure", "cmake -S . -B build"),
    task("cmake", "build", "cmake --build build", "build", true),
    task("cmake", "test", "ctest --test-dir build --output-on-failure", "test"),
  ];
}

export function sbtTasks(s: ProjectSnapshot): Task[] {
  if (!has(s, "build.sbt")) return [];
  return [task("sbt", "run", "sbt run", "run"), task("sbt", "compile", "sbt compile", "build", true), task("sbt", "test", "sbt test", "test")];
}

export function zigTasks(s: ProjectSnapshot): Task[] {
  if (!has(s, "build.zig")) return [];
  return [task("zig", "run", "zig build run", "run"), task("zig", "build", "zig build", "build", true), task("zig", "test", "zig build test", "test")];
}

// ── Deno, Make, Symfony ───────────────────────────────────────────────────

const runGroup = (name: string): Task["group"] =>
  /^(build|compile|all)$/.test(name) ? "build" : /^(test|check)$/.test(name) ? "test" : /^(run|dev|start|serve)$/.test(name) ? "run" : undefined;

export function denoTasks(s: ProjectSnapshot): Task[] {
  const file = ["deno.json", "deno.jsonc"].find((f) => s.text[f] !== undefined);
  if (!file) return [];
  const config = parseJsonc(s.text[file]) as { tasks?: Record<string, unknown> } | null;
  const tasks = Object.keys(config?.tasks ?? {}).map((name) => task("deno", name, `deno task ${name}`, runGroup(name)));
  return tasks.some((t) => t.group === "test") ? tasks : [...tasks, task("deno", "test", "deno test", "test")];
}

/** Cibles d'un Makefile, sans les cibles spéciales (.PHONY) ni les motifs (%.o). */
export function makeTargets(makefile: string): string[] {
  const out: string[] = [];
  for (const m of makefile.matchAll(/^([A-Za-z0-9][\w./-]*(?:[ \t]+[A-Za-z0-9][\w./-]*)*)[ \t]*:(?![=:])/gm))
    for (const name of m[1].split(/\s+/)) if (!out.includes(name) && !name.includes("/") && !name.includes(".")) out.push(name);
  return out.slice(0, 40);
}

export function makeTasks(s: ProjectSnapshot): Task[] {
  const file = ["Makefile", "makefile", "GNUmakefile"].find((f) => s.text[f] !== undefined);
  if (!file) return [];
  return makeTargets(s.text[file]).map((name) => task("make", name, `make ${name}`, runGroup(name)));
}

export function symfonyTasks(s: ProjectSnapshot): Task[] {
  if (!/"symfony\/framework-bundle"/.test(s.text["composer.json"] ?? "") || !hasDir(s, "bin")) return [];
  const out = [task("symfony", "serve", "php -S 127.0.0.1:8000 -t public", "run"), task("symfony", "cache:clear", "php bin/console cache:clear")];
  out.push(task("symfony", "debug:router", "php bin/console debug:router"), task("symfony", "doctrine:migrations:migrate", "php bin/console doctrine:migrations:migrate"));
  if (has(s, "phpunit.xml.dist") || has(s, "phpunit.xml")) out.push(task("symfony", "phpunit", s.windows ? "php bin/phpunit" : "bin/phpunit", "test"));
  return out;
}

// ── JavaScript ────────────────────────────────────────────────────────────

const JS_FRAMEWORKS: [string, string][] = [
  ["next", "Next.js"],
  ["nuxt", "Nuxt"],
  ["@sveltejs/kit", "SvelteKit"],
  ["@remix-run/dev", "Remix"],
  ["@react-router/dev", "React Router"],
  ["astro", "Astro"],
  ["@angular/core", "Angular"],
  ["@nestjs/core", "NestJS"],
  ["expo", "Expo"],
  ["react-native", "React Native"],
  ["gatsby", "Gatsby"],
  ["@redwoodjs/core", "RedwoodJS"],
  ["electron", "Electron"],
  ["@tauri-apps/cli", "Tauri"],
  ["vite", "Vite"],
  ["react-scripts", "Create React App"],
  ["@vue/cli-service", "Vue CLI"],
  ["express", "Express"],
  ["fastify", "Fastify"],
  ["hono", "Hono"],
];

/** Framework principal d'un package.json, le plus spécifique d'abord (Next.js avant Vite ou Express). */
export function jsFramework(packageJson: string): string | null {
  let pkg: { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };
  try {
    pkg = JSON.parse(packageJson);
  } catch {
    return null;
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  return JS_FRAMEWORKS.find(([dep]) => dep in deps)?.[1] ?? null;
}

// ── Ensemble ──────────────────────────────────────────────────────────────

export function frameworkTasks(s: ProjectSnapshot, dotnet: DotnetProject[] = []): Task[] {
  return [
    ...pythonTasks(s),
    ...rubyTasks(s),
    ...dotnetTasks(s, dotnet),
    ...dartTasks(s),
    ...goTasks(s),
    ...mixTasks(s),
    ...symfonyTasks(s),
    ...denoTasks(s),
    ...swiftTasks(s),
    ...cmakeTasks(s),
    ...sbtTasks(s),
    ...zigTasks(s),
    ...makeTasks(s),
  ];
}
