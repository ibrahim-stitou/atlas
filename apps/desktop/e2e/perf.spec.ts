// Mesures de performance suivies : démarrage, RAM au repos, ouverture d'un gros projet.
// Le relevé est joint au rapport et publié dans le résumé de la CI ; les budgets, larges, ne
// servent qu'à repérer une régression nette.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatPerf, perfMarkdown, type PerfReport } from "../src/lib/perfLogic";
import { expect, test } from "./app";

const DIRS = 200;
const PER_DIR = 100;

test("mesures de performance", async ({ lumen: { page, workspace } }) => {
  test.setTimeout(180_000);
  const report = () => page.evaluate(() => (window as unknown as { __lumenPerf: () => Promise<PerfReport> }).__lumenPerf());

  // Démarrage et RAM au repos, dans le petit dossier de travail.
  await page.waitForTimeout(5_000);
  const idle = await report();

  // Gros projet : 20 000 fichiers répartis dans 200 dossiers.
  const big = mkdtempSync(join(tmpdir(), "lumen-perf-"));
  try {
    for (let d = 0; d < DIRS; d++) {
      const dir = join(big, `module${String(d).padStart(3, "0")}`);
      mkdirSync(dir);
      for (let f = 0; f < PER_DIR; f++) writeFileSync(join(dir, `fichier${f}.ts`), `export const v${f} = ${f};\n`);
    }
    writeFileSync(join(big, "LISEZMOI.md"), "# Gros projet\n");
    await page.evaluate((dir) => localStorage.setItem("lumen.lastWorkspace", dir), big);
    const t0 = Date.now();
    await page.reload();
    await page.locator(".tree-row", { hasText: "module199" }).waitFor({ timeout: 60_000 });
    const openedMs = Date.now() - t0;

    // Ouverture rapide d'un fichier au fond du projet.
    const t1 = Date.now();
    await page.keyboard.press("Control+p");
    await page.keyboard.type("fichier42");
    await expect(page.locator(".palette-list li", { hasText: "fichier42.ts" }).first()).toBeVisible({ timeout: 30_000 });
    const quickOpenMs = Date.now() - t1;
    await page.keyboard.press("Escape");
    const bigReport = await report();

    const result: PerfReport = { ...idle, workspaceMs: bigReport.workspaceMs, indexMs: bigReport.indexMs, files: bigReport.files };
    const lines = [...formatPerf(result), `Gros projet, rechargement → arborescence : ${openedMs} ms`, `Ouverture rapide (Ctrl+P, 1re recherche) : ${quickOpenMs} ms`];
    console.log(lines.join("\n"));
    await test.info().attach("performances.json", { body: JSON.stringify({ ...result, openedMs, quickOpenMs }, null, 2), contentType: "application/json" });
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### Performances\n\n${perfMarkdown(result)}\n| Gros projet, rechargement → arborescence | ${openedMs} ms |\n| Ouverture rapide (Ctrl+P) | ${quickOpenMs} ms |\n\n`,
      );

    // Avec LUMEN_CDP, Lumen tourne déjà (souvent `pnpm tauri dev`, servi par Vite) : pas un démarrage à froid.
    if (!process.env.LUMEN_CDP) expect.soft(result.startupMs ?? 0, "démarrage").toBeLessThan(20_000);
    expect.soft(result.ramMb ?? 0, "RAM au repos (Mo)").toBeLessThan(1_500);
    expect.soft(result.files, "fichiers indexés").toBeGreaterThanOrEqual(DIRS * PER_DIR);
    expect.soft(result.indexMs ?? 0, "indexation").toBeLessThan(10_000);
    expect.soft(openedMs, "ouverture du gros projet").toBeLessThan(15_000);
  } finally {
    // Les autres tests attendent le dossier de travail habituel.
    await page.keyboard.press("Escape");
    await page.evaluate((dir) => localStorage.setItem("lumen.lastWorkspace", dir), workspace);
    await page.reload();
    await page.locator(".tree-row", { hasText: "hello.ts" }).waitFor({ timeout: 30_000 });
    try {
      rmSync(big, { recursive: true, force: true, maxRetries: 5 });
    } catch {}
  }
});
