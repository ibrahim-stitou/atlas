import { describe, expect, it } from "vitest";
import { adapterFor, adapterForType, latestExtension, launchTemplate, parseLaunchJson, substituteVars } from "./debugLogic";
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
    expect(adapterForType("node")).toBeUndefined();
  });

  it("trouve la version la plus récente d'une extension", () => {
    const names = ["xdebug.php-debug-1.9.0", "xdebug.php-debug-1.40.2", "xdebug.php-debug-pack-2.0.0", "ms-python.python-2025.1.0"];
    expect(latestExtension(names, "xdebug.php-debug")).toBe("xdebug.php-debug-1.40.2");
    expect(latestExtension(names, "absente")).toBeUndefined();
    expect(adapterForType("php")?.extension?.file).toBe("out/phpDebug.js");
    expect(adapterFor("/srv/app/index.PHP")?.type).toBe("php");
  });
});
