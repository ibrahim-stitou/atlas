import { describe, expect, it } from "vitest";
import {
  dartTasks,
  dotnetTasks,
  frameworkTasks,
  goTasks,
  jsFramework,
  makeTargets,
  mixTasks,
  type ProjectSnapshot,
  pythonCommand,
  pythonTasks,
  rubyTasks,
  symfonyTasks,
} from "./frameworkLogic";
import { npmTasks, runTasks, taskTitle } from "./taskLogic";

const snap = (files: Record<string, string>, dirs: string[] = [], windows = false): ProjectSnapshot => ({
  files: Object.keys(files).filter((f) => !f.includes("/")),
  dirs,
  text: files,
  windows,
});
const commands = (tasks: { label: string; command: string }[]) => Object.fromEntries(tasks.map((t) => [t.label, t.command]));

describe("Python", () => {
  it("Django : runserver avec l'environnement virtuel du projet", () => {
    const s = snap({ "manage.py": "", "requirements.txt": "Django>=5\npytest-django\n" }, [".venv"], true);
    const tasks = pythonTasks(s);
    expect(commands(tasks).runserver).toBe(".\\.venv\\Scripts\\python.exe manage.py runserver");
    expect(tasks.find((t) => t.label === "runserver")?.group).toBe("run");
    expect(commands(tasks)["pip install"]).toBe(".\\.venv\\Scripts\\python.exe -m pip install -r requirements.txt");
    expect(runTasks(tasks)[0].label).toBe("runserver");
  });

  it("FastAPI : module et variable de l'application", () => {
    const s = snap({ "pyproject.toml": '[project]\ndependencies = ["fastapi[standard]", "uvicorn"]\n', "app/main.py": "from fastapi import FastAPI\napi = FastAPI()\n" }, ["app"]);
    expect(commands(pythonTasks(s)).dev).toBe("python3 -m uvicorn app.main:api --reload");
  });

  it("Flask, uv et pytest", () => {
    const s = snap({ "pyproject.toml": 'dependencies = ["flask>=3", "pytest"]', "uv.lock": "", "app.py": "from flask import Flask\napp = Flask(__name__)\n" });
    const c = commands(pythonTasks(s));
    expect(c.run).toBe("uv run python -m flask --app app:app run --debug");
    expect(c.pytest).toBe("uv run python -m pytest");
    expect(c["uv sync"]).toBe("uv sync");
  });

  it("une dépendance n'est pas confondue avec un nom plus long", () => {
    const s = snap({ "requirements.txt": "flask-cors\n", "app.py": "app = Flask(__name__)" });
    expect(pythonTasks(s).some((t) => t.source === "flask")).toBe(false);
    expect(commands(pythonTasks(s))).not.toHaveProperty("main.py");
  });

  it("script simple : main.py lancé par l'interpréteur", () => {
    expect(commands(pythonTasks(snap({ "main.py": "print(1)" }, [], true)))["main.py"]).toBe("python main.py");
    expect(pythonCommand(snap({ "poetry.lock": "" }))).toBe("poetry run python");
  });
});

describe("Ruby", () => {
  it("Rails : serveur, tests RSpec, migrations", () => {
    const s = snap({ Gemfile: 'source "https://rubygems.org"\ngem "rails", "~> 8.0"\ngroup :test do\n  gem "rspec-rails"\nend\n' }, ["bin", "app"], true);
    const c = commands(rubyTasks(s));
    expect(c.server).toBe("ruby bin/rails server");
    expect(c.rspec).toBe("bundle exec rspec");
    expect(c["db:migrate"]).toBe("ruby bin/rails db:migrate");
    expect(c["bundle install"]).toBe("bundle install");
  });

  it("application Rack sans Rails", () => {
    const s = snap({ Gemfile: "gem 'sinatra'\n", "config.ru": "run App" });
    expect(commands(rubyTasks(s)).rackup).toBe("bundle exec rackup");
  });
});

describe(".NET", () => {
  const web = '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>';
  const lib = '<Project Sdk="Microsoft.NET.Sdk"></Project>';
  const tests = '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" /></ItemGroup><PropertyGroup><OutputType>Exe</OutputType></PropertyGroup></Project>';

  it("projet à la racine : watch, run, build, test", () => {
    const s = snap({ "Api.csproj": web });
    const tasks = dotnetTasks(s, [{ path: "Api.csproj", text: web }]);
    expect(commands(tasks)).toMatchObject({ watch: "dotnet watch run", run: "dotnet run", build: "dotnet build", test: "dotnet test" });
    expect(runTasks(tasks)[0].label).toBe("watch");
  });

  it("bibliothèque seule : pas de configuration de lancement", () => {
    expect(dotnetTasks(snap({ "Lib.csproj": lib }), [{ path: "Lib.csproj", text: lib }]).some((t) => t.group === "run")).toBe(false);
  });

  it("solution : un lancement par projet exécutable, sans les projets de test", () => {
    const s = snap({ "Shop.sln": "" }, ["src", "tests"], true);
    const tasks = dotnetTasks(s, [
      { path: "src/Shop.Api/Shop.Api.csproj", text: web },
      { path: "src/Shop.Core/Shop.Core.csproj", text: lib },
      { path: "tests/Shop.Tests/Shop.Tests.csproj", text: tests },
    ]);
    const c = commands(tasks);
    expect(c["run Shop.Api"]).toBe("dotnet run --project src\\Shop.Api\\Shop.Api.csproj");
    expect(c["watch Shop.Api"]).toBe("dotnet watch --project src\\Shop.Api\\Shop.Api.csproj run");
    expect(c.build).toBe("dotnet build Shop.sln");
    expect(tasks.filter((t) => t.group === "run")).toHaveLength(2);
  });
});

describe("Flutter, Go, Elixir, Symfony, Make", () => {
  it("Flutter reconnu à son SDK, Dart sinon", () => {
    const flutter = "dependencies:\n  flutter:\n    sdk: flutter\n  cupertino_icons: ^1.0.8\n";
    expect(commands(dartTasks(snap({ "pubspec.yaml": flutter })))).toMatchObject({ run: "flutter run", test: "flutter test" });
    expect(commands(dartTasks(snap({ "pubspec.yaml": "name: cli\n" }, ["bin"])))).toMatchObject({ run: "dart run", test: "dart test" });
  });

  it("Go : go run seulement pour un paquet main à la racine", () => {
    expect(commands(goTasks(snap({ "go.mod": "module x", "main.go": "package main\n" }))).run).toBe("go run .");
    expect(goTasks(snap({ "go.mod": "module x" })).some((t) => t.group === "run")).toBe(false);
  });

  it("Phoenix", () => {
    const mix = "defp deps do\n  [\n    {:phoenix, \"~> 1.7\"},\n  ]\nend";
    expect(commands(mixTasks(snap({ "mix.exs": mix })))["phx.server"]).toBe("mix phx.server");
  });

  it("Symfony", () => {
    const s = snap({ "composer.json": '{"require":{"symfony/framework-bundle":"7.*"}}', "phpunit.xml.dist": "" }, ["bin", "public"]);
    expect(commands(symfonyTasks(s))).toMatchObject({ serve: "php -S 127.0.0.1:8000 -t public", phpunit: "bin/phpunit" });
  });

  it("cibles d'un Makefile", () => {
    const mk = ".PHONY: run test\nCC := gcc\nall: build\nbuild test:\n\tgo build\nrun:\n\t./app\n%.o: %.c\n\t$(CC)\n";
    expect(makeTargets(mk)).toEqual(["all", "build", "test", "run"]);
  });

  it("aucun framework : aucune tâche", () => {
    expect(frameworkTasks(snap({ "README.md": "" }))).toEqual([]);
  });
});

describe("JavaScript", () => {
  it("framework le plus spécifique", () => {
    expect(jsFramework('{"dependencies":{"next":"15","react":"19"},"devDependencies":{"vite":"6"}}')).toBe("Next.js");
    expect(jsFramework('{"dependencies":{"@nestjs/core":"11","express":"5"}}')).toBe("NestJS");
    expect(jsFramework('{"dependencies":{"lodash":"4"}}')).toBeNull();
  });

  it("scripts de lancement des frameworks (start:dev, develop) et libellé", () => {
    const tasks = npmTasks('{"scripts":{"start:dev":"nest start --watch","develop":"gatsby develop","lint":"eslint"}}', "npm");
    expect(tasks.filter((t) => t.group === "run").map((t) => t.label)).toEqual(["start:dev", "develop"]);
    expect(taskTitle({ ...tasks[0], framework: "NestJS" })).toBe("npm (NestJS) : start:dev");
  });
});
