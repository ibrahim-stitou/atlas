// Parcours essentiels dans le vrai Atlas : ouvrir, modifier, enregistrer, chercher.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { command, expect, isolated, test } from "./app";

test.describe.configure({ mode: "serial" });

test("ouvre le dossier de travail dans l'explorateur", async ({ atlas: { page } }) => {
  await expect(page.locator(".statusbar")).toBeVisible();
  for (const name of ["hello.ts", "notes.md", "src"]) await expect(page.locator(".tree-row", { hasText: name }).first()).toBeVisible();
});

test("ouverture rapide, modification et enregistrement", async ({ atlas: { page, workspace } }) => {
  await page.keyboard.press("Control+p");
  await page.keyboard.type("hello.ts");
  await page.keyboard.press("Enter");
  const tab = page.locator(".tab", { hasText: "hello.ts" });
  await expect(tab).toHaveClass(/active/);
  await expect(page.locator(".cm-content")).toContainText("greet");

  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n// modifié par le test\n");
  await expect(tab.locator(".dirty")).toBeVisible();

  await page.keyboard.press("Control+s");
  await expect(tab.locator(".dirty")).toHaveCount(0);
  await expect.poll(() => readFileSync(join(workspace, "hello.ts"), "utf8")).toContain("// modifié par le test");
});

test("recherche dans les fichiers", async ({ atlas: { page } }) => {
  await page.keyboard.press("Control+Shift+F");
  const input = page.locator(".search-box input").first();
  await input.fill("aiguille");
  await input.press("Enter");
  await expect(page.locator(".search-results")).toContainText("deep.txt");
});

test("palette de commandes", async ({ atlas: { page } }) => {
  await page.keyboard.press("Control+Shift+P");
  await page.locator(".palette input").fill(">rechercher des mises à jour");
  await expect(page.locator(".palette-list li").first()).toContainText("Atlas : rechercher des mises à jour");
  await page.keyboard.press("Escape");
  await expect(page.locator(".palette")).toHaveCount(0);
});

test("panneau du bas à onglets", async ({ atlas: { page } }) => {
  const panel = page.locator(".terminal-panel");
  await page.keyboard.press("Control+Shift+M");
  await expect(panel).toBeVisible();
  await expect(page.locator(".panel-tab.active")).toContainText("Problèmes");
  await expect(page.locator(".problems-view:not(.todo-view)")).toBeVisible();
  await page.locator(".panel-tab", { hasText: "TODO" }).click();
  await expect(page.locator(".todo-view")).toBeVisible();
  await page.locator(".panel-tab", { hasText: "Sortie" }).click();
  await expect(page.locator(".output-view").first()).toBeVisible();
  // Ctrl+J masque puis rouvre le dernier onglet affiché.
  await page.keyboard.press("Control+j");
  await expect(panel).toBeHidden();
  await page.keyboard.press("Control+j");
  await expect(page.locator(".panel-tab.active")).toContainText("Sortie");
  await page.keyboard.press("Control+j");
});

test("paramètres : changer de thème", async ({ atlas: { page } }) => {
  test.skip(!isolated, "modifie settings.json");
  const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());
  await command(page, "thème de couleur");
  // Sélecteur de thème : on choisit un thème clair, l'arrière-plan doit changer.
  await page.keyboard.type("clair");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim())).not.toBe(before);
});
