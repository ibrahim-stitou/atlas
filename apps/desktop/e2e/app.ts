// Fixture des tests de bout en bout : lance le vrai Lumen (exécutable Tauri, WebView2) avec le
// port de débogage CDP ouvert, et s'y connecte avec Playwright. Windows uniquement : c'est
// WebView2 qui expose CDP (WebKitGTK et WKWebView ne le font pas).
//
// Variables :
// - LUMEN_EXE : exécutable à lancer (défaut : target/debug/lumen-desktop.exe) ;
// - LUMEN_CDP : URL d'un Lumen déjà lancé (ex. http://localhost:9222, l'app de `pnpm tauri dev`) ;
//   rien n'est lancé ni arrêté dans ce cas, et les tests qui modifient les paramètres sont sautés.
import { test as base, chromium, type Browser, type Page } from "@playwright/test";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../../..");
const PORT = 9333;

async function waitForCdp(url: string, timeoutMs: number, child?: ChildProcess, log?: string[], diagnose?: () => string) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (child && child.exitCode !== null)
      throw new Error(`Lumen s'est arrêté (code ${child.exitCode}) avant d'ouvrir ${url} :\n${log?.join("") ?? ""}`);
    try {
      if ((await fetch(`${url}/json/version`)).ok) return;
    } catch {
      // pas encore prêt
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Lumen n'a pas ouvert ${url} en ${timeoutMs / 1000} s. Sortie :\n${log?.join("").slice(-4000) ?? ""}\n${diagnose?.() ?? ""}`);
}

/** État du lancement quand CDP ne répond pas : processus WebView2, ports ouverts, profil créé. */
function diagnostics(child: ChildProcess | undefined, profile: string | undefined) {
  const run = (cmd: string) => {
    try {
      return execSync(cmd, { encoding: "utf8", timeout: 15_000 });
    } catch (e) {
      return `${cmd} : ${e instanceof Error ? e.message : String(e)}`;
    }
  };
  const tree = (dir: string, depth: number): string[] =>
    !existsSync(dir) || depth < 0
      ? []
      : readdirSync(dir, { withFileTypes: true }).flatMap((e) => [join(dir, e.name), ...(e.isDirectory() ? tree(join(dir, e.name), depth - 1) : [])]);
  const listening = run("netstat -ano -p tcp")
    .split("\n")
    .filter((l) => l.includes("LISTENING") && /:93\d\d\b/.test(l));
  return [
    `pid ${child?.pid ?? "?"}, code ${child?.exitCode ?? "en cours"}`,
    run('tasklist /fo csv /nh /fi "IMAGENAME eq msedgewebview2.exe"').split("\n").slice(0, 5).join("\n"),
    run('tasklist /fo csv /nh /fi "IMAGENAME eq lumen-desktop.exe"'),
    listening.join("\n") || "aucun port 93xx en écoute",
    // Le port est-il passé au processus principal de WebView2, ou une stratégie le bloque-t-elle ?
    run(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"name='msedgewebview2.exe'\\" | Where-Object { $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.CommandLine }"`,
    ),
    run("reg query HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge /s"),
    run("reg query HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2 /s"),
    `profil :\n${profile ? tree(profile, 2).slice(0, 40).join("\n") : "-"}`,
  ].join("\n");
}

export interface LumenApp {
  page: Page;
  /** Copie jetable de e2e/fixture, ouverte comme dossier de travail. */
  workspace: string;
}

export const test = base.extend<{ lumen: LumenApp }, { app: LumenApp }>({
  app: [
    async ({}, use) => {
      const workspace = mkdtempSync(join(tmpdir(), "lumen-e2e-"));
      cpSync(join(import.meta.dirname, "fixture"), workspace, { recursive: true });

      let child: ChildProcess | undefined;
      const log: string[] = [];
      let profile: string | undefined;
      let url = process.env.LUMEN_CDP;
      if (!url) {
        url = `http://127.0.0.1:${PORT}`;
        // Profil à part : localStorage, paramètres et caches vierges, rien de partagé avec le
        // Lumen de l'utilisateur.
        profile = mkdtempSync(join(tmpdir(), "lumen-e2e-profile-"));
        child = spawn(process.env.LUMEN_EXE ?? join(ROOT, "target/debug/lumen-desktop.exe"), [], {
          env: {
            ...process.env,
            // Lu par Lumen (create_main_window, lib.rs), qui ouvre le port CDP de WebView2 ; la
            // variable WebView2 reste pour les WebView2 qui l'honorent encore.
            LUMEN_CDP_PORT: String(PORT),
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
            WEBVIEW2_USER_DATA_FOLDER: profile,
            // Paramètres et historique local jetables (voir lumen_dir dans fs.rs).
            LUMEN_USER_DIR: join(profile, "lumen"),
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        child.on("error", (e) => log.push(`lancement impossible : ${e.message}\n`));
        child.stdout?.on("data", (d) => log.push(String(d)));
        child.stderr?.on("data", (d) => log.push(String(d)));
      }
      // Premier démarrage de WebView2 sur un runner CI : lent.
      await waitForCdp(url, 120_000, child, log, () => diagnostics(child, profile));
      const browser: Browser = await chromium.connectOverCDP(url);
      const page = await findPage(browser);

      // Laisse Lumen relever sa durée de démarrage (perf.ts) avant le rechargement.
      await page.locator(".statusbar").waitFor({ timeout: 30_000 });
      await page.waitForFunction(() => sessionStorage.getItem("lumen.startupMs"), null, { timeout: 5_000 }).catch(() => {});

      // Ouvre le dossier comme au démarrage : Lumen rouvre le dernier dossier de travail.
      await page.evaluate((dir) => localStorage.setItem("lumen.lastWorkspace", dir), workspace);
      await page.reload();
      await page.locator(".tree-row", { hasText: "hello.ts" }).waitFor({ timeout: 30_000 });

      await use({ page, workspace });

      await browser.close().catch(() => {});
      child?.kill();
      // Laisse WebView2 relâcher ses fichiers avant de nettoyer.
      await new Promise((r) => setTimeout(r, 1000));
      // Avec LUMEN_CDP, le Lumen lancé garde le dossier ouvert : il restera dans %TEMP%.
      for (const dir of [workspace, profile]) if (dir) try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
    },
    { scope: "worker", timeout: 240_000 },
  ],
  lumen: async ({ app }, use) => {
    // Chaque test part d'un état connu : palettes fermées, onglets fermés.
    await app.page.keyboard.press("Escape");
    await use(app);
  },
});

async function findPage(browser: Browser): Promise<Page> {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    for (const context of browser.contexts())
      for (const page of context.pages()) if (/^(https?|tauri):/.test(page.url()) && !page.url().includes("devtools")) return page;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("page de Lumen introuvable");
}

export const expect = test.expect;

/** Faux quand on pilote un Lumen déjà lancé : ses paramètres sont ceux de l'utilisateur. */
export const isolated = !process.env.LUMEN_CDP;

/** Lance une commande de la palette par son titre. */
export async function command(page: Page, title: string) {
  await page.keyboard.press("Control+Shift+P");
  // La palette s'ouvre sur « > » (mode commandes) : on le garde.
  await page.locator(".palette input").fill(`>${title}`);
  await page.locator(".palette-list li", { hasText: title }).first().click();
}
