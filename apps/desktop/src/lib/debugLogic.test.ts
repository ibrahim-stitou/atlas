import { describe, expect, it } from "vitest";
import {
  adapterFor,
  adapterForType,
  cargoBinary,
  hoverExpression,
  javaLaunchRequest,
  latestExtension,
  launchTemplate,
  nativePath,
  NODE_BRIDGE,
  parseLaunchJson,
  pickMainClass,
  relayArgs,
  substituteVars,
  TCP_BRIDGE,
} from "./debugLogic";
import { parseJsonc } from "./taskLogic";

describe("launch.json", () => {
  it("lit les configurations valides, commentaires et virgules finales compris", () => {
    const text = `{
      // commentaire
      "version": "0.2.0",
      "configurations": [
        { "name": "A", "type": "debugpy", "request": "launch", "program": "\${file}", },
        { "name": "sans type", "request": "launch" },
        { "name": "B", "type": "python", "request": "attach", "connect": { "port": 5678 } },
      ],
    }`;
    expect(parseLaunchJson(text, parseJsonc).map((c) => c.name)).toEqual(["A", "B"]);
    expect(parseLaunchJson("pas du json", parseJsonc)).toEqual([]);
    expect(parseLaunchJson(launchTemplate(), parseJsonc)).toHaveLength(3);
    const php = parseLaunchJson(launchTemplate("php"), parseJsonc);
    expect(php.map((c) => c.type)).toEqual(["php", "php", "php", "php"]);
    expect(substituteVars(php[3], { workspaceFolder: "/srv/app" }).pathMappings).toEqual({ "/var/www/html": "/srv/app" });
    expect(substituteVars(php[1], { workspaceFolder: "/srv/app", file: "/srv/app/a.php" }).env).toEqual({ XDEBUG_CONFIG: "client_port=${port}" });
  });

  it("remplace les variables", () => {
    const cfg = {
      program: "${file}",
      cwd: "${workspaceFolder}",
      args: ["${relativeFile}", "${fileBasenameNoExtension}", "${env:HOME}", "${inconnue}", "${workspaceFolderBasename}"],
      env: { DIR: "${fileDirname}" },
      port: 5678,
    };
    expect(substituteVars(cfg, { workspaceFolder: "C:\\p", file: "C:\\p\\src\\app.py", env: { HOME: "C:\\Users\\x" } })).toEqual({
      program: "C:\\p\\src\\app.py",
      cwd: "C:\\p",
      args: ["src\\app.py", "app", "C:\\Users\\x", "${inconnue}", "p"],
      env: { DIR: "C:\\p\\src" },
      port: 5678,
    });
  });

  it("associe un type à son adaptateur", () => {
    expect(adapterForType("debugpy")?.type).toBe("python");
    expect(adapterForType("python")?.type).toBe("python");
    expect(adapterForType("cobol")).toBeUndefined();
  });

  it("trouve la version la plus récente d'une extension", () => {
    const names = ["xdebug.php-debug-1.9.0", "xdebug.php-debug-1.40.2", "xdebug.php-debug-pack-2.0.0", "ms-python.python-2025.1.0"];
    expect(latestExtension(names, "xdebug.php-debug")).toBe("xdebug.php-debug-1.40.2");
    expect(latestExtension(names, "absente")).toBeUndefined();
    expect(adapterForType("php")?.extension?.file).toBe("out/phpDebug.js");
    expect(adapterFor("/srv/app/index.PHP")?.type).toBe("php");
  });

  it("lit le binaire d'un Cargo.toml et reconnaît Node et Rust", () => {
    expect(cargoBinary('[package]\nname = "demo-app" # nom\nversion = "0.1.0"\n')).toBe("demo-app");
    expect(cargoBinary('[package]\r\nname = "lib"\r\n[[bin]]\r\nname = "outil"\r\npath = "src/main.rs"\r\n')).toBe("outil");
    expect(cargoBinary('[workspace]\nmembers = ["a"]\n')).toBeUndefined();
    expect(adapterFor("/p/src/main.rs")?.build).toBe("cargo");
    expect(adapterFor("/p/index.ts")?.type).toBe("pwa-node");
    expect(adapterForType("node")?.extension?.bridge).toBe("jsdebug");
    for (const lang of ["node", "rust"] as const) expect(parseLaunchJson(launchTemplate(lang), parseJsonc).length).toBeGreaterThan(0);
  });

  it("trouve l'expression survolée", () => {
    expect(hoverExpression("    total += v", 6)?.expression).toBe("total");
    expect(hoverExpression("print(self.config.name)", 18)).toEqual({ expression: "self.config.name", from: 6, to: 22 });
    expect(hoverExpression("echo $user->name;", 13)?.expression).toBe("$user->name");
    expect(hoverExpression("    return total", 6)).toBeNull();
    expect(hoverExpression("x = 42", 5)).toBeNull();
    expect(hoverExpression("a + b", 2)).toBeNull();
  });
});

describe("relais Node des adaptateurs", () => {
  it("est un script JavaScript valide", () => {
    // Un saut de ligne réel dans une chaîne a déjà cassé le relais : node quittait aussitôt.
    expect(() => new Function("require", "process", NODE_BRIDGE)).not.toThrow();
  });
});

describe("débogueur Java", () => {
  it("passe par JDT LS pour .java et le type java de launch.json", () => {
    expect(adapterFor("C:\\p\\src\\main\\java\\App.java")?.server).toBe("jdtls");
    expect(adapterForType("java")?.type).toBe("java");
    const configs = parseLaunchJson(launchTemplate("java"), parseJsonc);
    expect(configs.map((c) => c.request)).toEqual(["launch", "launch", "attach"]);
    expect(configs[2].port).toBe(5005);
  });

  it("envoie les chemins Windows avec des barres obliques inverses", () => {
    expect(nativePath("C:/p/src/App.java")).toBe("C:\\p\\src\\App.java");
    expect(nativePath("C:\\p/src\\App.java")).toBe("C:\\p\\src\\App.java");
    expect(nativePath("/home/u/App.java")).toBe("/home/u/App.java");
  });

  it("relaie le port DAP avec Node, sinon Python", () => {
    expect(relayArgs("C:\\Program Files\\nodejs\\node.exe", 4711)).toEqual(["-e", NODE_BRIDGE, "connect", "4711"]);
    expect(relayArgs("/usr/bin/python3", 4711)).toEqual(["-c", TCP_BRIDGE, "127.0.0.1", "4711"]);
  });

  it("choisit la classe principale du fichier actif, ou la seule", () => {
    const app = { mainClass: "com.x.App", projectName: "demo", filePath: "C:\\p\\src\\App.java" };
    const tool = { mainClass: "com.x.Tool", projectName: "demo", filePath: "C:\\p\\src\\Tool.java" };
    expect(pickMainClass([app, tool], "c:/p/src/Tool.java")).toBe(tool);
    expect(pickMainClass([app, tool], "C:\\p\\src\\Other.java")).toBeNull();
    expect(pickMainClass([app], "C:\\p\\src\\Other.java")).toBe(app);
    expect(pickMainClass([], "x")).toBeNull();
  });

  it("construit la requête launch avec le classpath et les champs de launch.json", () => {
    const r = javaLaunchRequest({ mainClass: "com.x.App", projectName: "demo" }, [["m.jar"], ["a.jar", "b"]], "/p", {
      args: ["--server.port=0", "a b"],
      vmArgs: "-Xmx1g",
      cwd: "/q",
    });
    expect(r).toMatchObject({ type: "java", request: "launch", mainClass: "com.x.App", projectName: "demo", modulePaths: ["m.jar"], classPaths: ["a.jar", "b"], cwd: "/q" });
    expect(r.args).toBe('--server.port=0 "a b"');
    expect(r.vmArgs).toBe("-Xmx1g");
  });
});
