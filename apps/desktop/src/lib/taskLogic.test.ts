import { describe, expect, it } from "vitest";
import { commandArgs, composeServices, composeTasks, composerTasks, findLinks, npmTasks, packageManager, parseProblems, tasksJsonTasks } from "./taskLogic";

describe("détection des tâches", () => {
  it("lit les scripts npm et le gestionnaire de paquets", () => {
    expect(packageManager(["package.json", "pnpm-lock.yaml"])).toBe("pnpm");
    expect(packageManager(["package.json"])).toBe("npm");
    const tasks = npmTasks('{"scripts":{"build":"vite build","test":"vitest","dev":"vite"}}', "pnpm");
    expect(tasks.map((t) => [t.label, t.command, t.group])).toEqual([
      ["build", "pnpm run build", "build"],
      ["test", "pnpm run test", "test"],
      ["dev", "pnpm run dev", "run"],
    ]);
    expect(npmTasks("{pas du json", "npm")).toEqual([]);
  });

  it("ignore les scripts composer pre/post", () => {
    expect(composerTasks('{"scripts":{"post-install-cmd":"x","test":"phpunit"}}').map((t) => t.command)).toEqual(["composer run-script test"]);
  });

  it("lit un tasks.json avec commentaires", () => {
    const text = `{
      // commentaire
      "version": "2.0.0",
      "tasks": [
        { "label": "compiler", "type": "shell", "command": "make", "args": ["all", "a b"],
          "options": { "cwd": "\${workspaceFolder}/sub" }, "group": { "kind": "build", "isDefault": true } },
        { "label": "sans commande" },
      ],
    }`;
    expect(tasksJsonTasks(text, "C:/p")).toEqual([
      { label: "compiler", source: "tasks.json", command: 'make all "a b"', cwd: "C:/p/sub", group: "build", isDefault: true },
    ]);
  });

  it("trouve les services docker compose", () => {
    const yaml = "version: '3'\nservices:\n  odoo:\n    image: odoo:17\n    ports:\n      - 8069:8069\n  db:\n    image: postgres\nvolumes:\n  data:\n";
    expect(composeServices(yaml)).toEqual(["odoo", "db"]);
    const tasks = composeTasks("compose.yaml", ["db"]);
    expect(tasks.find((t) => t.label === "logs -f db")?.command).toBe("docker compose logs -f --tail=200 db");
    expect(composeTasks("docker-compose.dev.yml", [])[0].command).toBe("docker compose -f docker-compose.dev.yml up -d");
  });

  it("fait exécuter une commande par chaque shell", () => {
    expect(commandArgs("pwsh", "npm test")).toEqual(["-NoLogo", "-NoProfile", "-Command", "npm test"]);
    expect(commandArgs("cmd", "npm test")).toEqual(["/d", "/s", "/c", "npm test"]);
    expect(commandArgs("gitbash", "npm test")).toEqual(["-lc", "npm test"]);
  });
});

describe("problèmes", () => {
  it("reconnaît tsc, rustc, gcc, PHP, Python et eslint", () => {
    const out = [
      "\x1b[96msrc/a.ts\x1b[0m(3,5): error TS2322: Type 'string' is not assignable.",
      "src/b.ts:7:1 - error TS1005: ';' expected.",
      "error[E0308]: mismatched types",
      "  --> src/main.rs:4:5",
      "warning: unused variable: `x`",
      "  --> src/lib.rs:10:9",
      "error: could not compile `demo`",
      "main.c:12:3: warning: unused variable 'y' [-Wunused-variable]",
      "PHP Parse error:  syntax error, unexpected '}' in C:\\www\\app.php on line 14",
      'Traceback (most recent call last):',
      '  File "app/main.py", line 9, in <module>',
      "    run()",
      "ZeroDivisionError: division by zero",
      "",
      "C:\\p\\src\\c.js",
      "  12:5  error  'z' is not defined  no-undef",
      "  13:1  warning  Unexpected console statement  no-console",
    ].join("\r\n");
    expect(parseProblems(out).map((p) => [p.file, p.line, p.column, p.severity, p.source])).toEqual([
      ["src/a.ts", 3, 5, "error", "TS2322"],
      ["src/b.ts", 7, 1, "error", "TS1005"],
      ["src/main.rs", 4, 5, "error", "rustc E0308"],
      ["src/lib.rs", 10, 9, "warning", "rustc"],
      ["main.c", 12, 3, "warning", ""],
      ["C:\\www\\app.php", 14, 1, "error", "php"],
      ["app/main.py", 9, 1, "error", "python"],
      ["C:\\p\\src\\c.js", 12, 5, "error", "eslint no-undef"],
      ["C:\\p\\src\\c.js", 13, 1, "warning", "eslint no-console"],
    ]);
  });

  it("sépare les lignes repositionnées par ConPTY", () => {
    const out = "\x1b[?25l> node fail.js\x1b[5;1Hsrc/calc.ts(2,3): error TS2322: Mauvais type.\x1b[K\r\n";
    expect(parseProblems(out).map((p) => p.file)).toEqual(["src/calc.ts"]);
  });

  it("ne trouve rien dans une sortie normale", () => {
    expect(parseProblems("vite v6 building for production...\n✓ 42 modules transformed.\nbuilt in 1.5s")).toEqual([]);
  });
});

describe("liens du terminal", () => {
  it("repère adresses et chemins avec ligne", () => {
    const links = findLinks("voir http://localhost:5173/, src/a.ts:12:3 et lib\\b.rs(4,2) puis app.ts");
    expect(links.map((l) => [l.kind, l.text, l.path, l.line, l.column])).toEqual([
      ["url", "http://localhost:5173/", undefined, undefined, undefined],
      ["file", "src/a.ts:12:3", "src/a.ts", 12, 3],
      ["file", "lib\\b.rs(4,2)", "lib\\b.rs", 4, 2],
    ]);
  });

  it("ignore les nombres et les noms seuls", () => {
    expect(findLinks("built in 1.5s, version 2.0.1, voir index.html")).toEqual([]);
    expect(findLinks('  File "app/x.py", line 3')[0]).toMatchObject({ path: "app/x.py", line: 3 });
    expect(findLinks("C:\\Users\\moi\\p\\a.php:14")[0]).toMatchObject({ path: "C:\\Users\\moi\\p\\a.php", line: 14 });
  });
});

describe("bouton Exécuter", () => {
  it("Tomcat pour un war sans serveur déclaré", async () => {
    const { mavenTasks, CARGO_PLUGIN } = await import("./taskLogic");
    const war = "<project><packaging>war</packaging><dependency><groupId>jakarta.platform</groupId></dependency></project>";
    const tomcat = mavenTasks(war, "mvn").find((t) => t.group === "run")!;
    expect(tomcat.label).toBe("Tomcat 10.1.63");
    expect(tomcat.command).toContain(`mvn package -DskipTests ${CARGO_PLUGIN}:run "-Dcargo.maven.containerId=tomcat10x"`);
    expect(tomcat.command).toContain('"-Dcargo.maven.containerUrl=https://repo.maven.apache.org/maven2/org/apache/tomcat/tomcat/10.1.63/tomcat-10.1.63.zip"');
    const javax = mavenTasks("<packaging>war</packaging><artifactId>javax.servlet-api</artifactId>", "mvn").find((t) => t.group === "run")!;
    expect(javax.label).toBe("Tomcat 9.0.125");
    // Serveur déjà déclaré, ou Spring Boot : pas de Tomcat ajouté.
    expect(mavenTasks("<packaging>war</packaging><artifactId>jetty-maven-plugin</artifactId>", "mvn").filter((t) => t.group === "run").map((t) => t.label)).toEqual(["jetty:run"]);
    expect(mavenTasks("<packaging>war</packaging><artifactId>spring-boot-maven-plugin</artifactId>", "mvn").filter((t) => t.group === "run").map((t) => t.label)).toEqual(["spring-boot:run"]);
    expect(mavenTasks("<packaging>jar</packaging>", "mvn").some((t) => t.group === "run")).toBe(false);
  });
  it("ordre des configurations", async () => {
    const { runTasks, npmTasks, gradleTasks } = await import("./taskLogic");
    const tasks = [...npmTasks('{"scripts":{"start":"node .","dev":"vite","lint":"eslint"}}', "npm"), ...gradleTasks("id 'org.springframework.boot'", "gradle")];
    expect(runTasks(tasks).map((t) => t.label)).toEqual(["bootRun", "dev", "start"]);
    expect(runTasks(tasks, "npm:start").map((t) => t.label)).toEqual(["start", "bootRun", "dev"]);
  });
});
