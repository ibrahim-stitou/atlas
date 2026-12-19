// Extension Atlas d'exemple, en TypeScript : les mêmes commandes et la même analyse que l'exemple
// Rust (`../hello`). Compilée en composant WebAssembly par ComponentizeJS (`npm run build`).
import { replaceSelection, selection } from "atlas:api/editor@0.1.0";
import { fetch } from "atlas:api/net@0.1.0";
import { get } from "atlas:api/settings@0.1.0";
import type { Diagnostic } from "atlas:api/types@0.1.0";
import { showMessage } from "atlas:api/window@0.1.0";

export function activate(): void {}

/** Une erreur levée devient l'erreur renvoyée à Atlas (`result<_, string>`). */
export function runCommand(command: string, _args: string): string {
  switch (command) {
    case "hellots.greet":
      showMessage("info", "Bonjour depuis une extension TypeScript !");
      return JSON.stringify("ok");
    // Droits `workspace:read` et `workspace:write`.
    case "hellots.upper": {
      const text = selection();
      if (text === undefined) throw "aucune sélection";
      replaceSelection(text.toUpperCase());
      return JSON.stringify([...text].length);
    }
    // Droit `net:api.github.com` : HTTPS seulement, vers les domaines accordés.
    case "hellots.zen": {
      const r = fetch({ method: "GET", url: "https://api.github.com/zen", headers: [["user-agent", "atlas-extension-hello-ts"]] });
      const text = new TextDecoder().decode(r.body);
      showMessage("info", `${r.status} : ${text}`);
      return JSON.stringify(r.status);
    }
    // Boucle sans fin : l'hôte l'interrompt après 5 s.
    case "hellots.loop":
      for (;;) {}
    default:
      throw `commande inconnue : ${command}`;
  }
}

/** Signale les marqueurs (`TODO`, ou le paramètre `hellots.marker`) ; colonnes en UTF-16, comme JS. */
export function diagnose(_path: string, text: string): Diagnostic[] {
  const raw = get("hellots.marker");
  const value = raw === undefined ? undefined : JSON.parse(raw);
  const marker = typeof value === "string" && value ? value : "TODO";
  const found: Diagnostic[] = [];
  text.split("\n").forEach((content, line) => {
    const column = content.indexOf(marker);
    if (column < 0) return;
    found.push({ line, column, endLine: line, endColumn: column + marker.length, severity: "info", message: `${marker} : reste à faire` });
  });
  return found;
}
