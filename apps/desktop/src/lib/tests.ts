// Tests : découverte des fichiers de test, lancement dans un terminal, résultats dans
// l'explorateur et dans l'éditeur (marge, diagnostics), couverture de code.

import { type EditorState, type Range, RangeSet, StateEffect } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, gutter, GutterMarker, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { startDebugging } from "./debug";
import { fs } from "./ipc";
import { type LspDiagnostic, setTaskDiagnostics } from "./lsp";
import { notifyInfo, notifyWarning } from "./notify";
import { absoluteFrom, norm, relativeTo } from "./paths";
import { commandArgs, gradleCommand, mavenCommand } from "./taskLogic";
import { invoke } from "@tauri-apps/api/core";
import { defaultProfile, loadProfiles, openTerminal } from "./terminals";
import {
  detectFrameworks,
  type FileCoverage,
  type Framework,
  frameworkOf,
  isJava,
  javaClassOf,
  mergeJavaResults,
  parseCargo,
  parseClover,
  parseJestJson,
  parseJunit,
  parseJacoco,
  parseLcov,
  GRADLE_DEBUG_PORT,
  parseTests,
  type Status,
  type TestCase,
  testCommand,
  type TestResult,
} from "./testLogic";
import { showSidebar } from "./ui";
import { docPath, eachView, editorHooks, openFile, workspace } from "./workspace";

export interface TestFile {
  path: string;
  rel: string;
  framework: Framework;
  tests: TestCase[];
}

export interface Outcome {
  status: Status;
  message?: string;
  duration?: number;
}

const IGNORED = /(^|\/)(node_modules|vendor|target|dist|build|\.git|\.venv|venv|__pycache__)\//;
const MAX_FILES = 600;

export const [frameworks, setFrameworks] = createSignal<Framework[]>([]);
export const [testFiles, setTestFiles] = createSignal<TestFile[]>([]);
export const [discovering, setDiscovering] = createSignal(false);
/** Résultat par test : clé `fichier#nom`. */
export const [outcomes, setOutcomes] = createStore<Record<string, Outcome>>({});
export const [coverageShown, setCoverageShown] = createSignal(false);
let coverage: Record<string, FileCoverage> = {};

const fileKey = (p: string) => norm(p).toLowerCase();
export const testKey = (path: string, name: string) => `${fileKey(path)}#${name}`;
const sep = (root: string) => (root.includes("\\") ? "\\" : "/");

// ── Découverte ─────────────────────────────────────────────────────────────

export async function discoverTests() {
  const root = workspace();
  if (!root) return;
  setDiscovering(true);
  try {
    const at = (n: string) => `${root}${sep(root)}${n}`;
    const names = (await fs.listDir(root).catch(() => [])).filter((e) => !e.isDir).map((e) => e.name);
    const read = (n: string) => (names.includes(n) ? fs.readFile(at(n)).catch(() => null) : Promise.resolve(null));
    const fw = detectFrameworks({ names, packageJson: await read("package.json"), composerJson: await read("composer.json") });
    const all = await fs.listFiles(root).catch(() => []);
    if (!fw.includes("pytest") && all.some((f) => !IGNORED.test(f.rel) && /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(f.rel))) fw.push("pytest");
    setFrameworks([...fw]);
    if (!fw.length) return setTestFiles([]);
    const candidates = all
      .filter((f) => !IGNORED.test(f.rel) && frameworkOf(f.rel, fw))
      .slice(0, MAX_FILES);
    const out: TestFile[] = [];
    for (const f of candidates) {
      const framework = frameworkOf(f.rel, fw)!;
      const text = await fs.readFile(f.path).catch(() => "");
      if (framework === "cargo" && !text.includes("#[")) continue;
      const tests = parseTests(text, framework);
      if (tests.length) out.push({ path: f.path, rel: f.rel, framework, tests });
    }
    setTestFiles(out.sort((a, b) => a.rel.localeCompare(b.rel)));
  } finally {
    setDiscovering(false);
    refreshEditors();
  }
}

/** Les tests d'un fichier enregistré sont relus. */
editorHooks.saved.push((path, text) => {
  const fw = frameworkOf(path, frameworks());
  if (!fw) return;
  const tests = parseTests(text, fw);
  const others = testFiles().filter((f) => fileKey(f.path) !== fileKey(path));
  const rel = relativeTo(workspace(), path);
  setTestFiles((tests.length ? [...others, { path, rel, framework: fw, tests }] : others).sort((a, b) => a.rel.localeCompare(b.rel)));
});

// ── Lancement ──────────────────────────────────────────────────────────────

export interface RunOptions {
  file?: TestFile;
  test?: TestCase;
  coverage?: boolean;
  /** Java : la JVM des tests attend un débogueur sur ce port. */
  debugPort?: number;
  /** Appelé quand la JVM des tests écoute sur `debugPort`. */
  onDebugReady?: () => void;
}

/** Lance tous les tests (un terminal par framework), un fichier ou un test. */
export async function runTests(opts: RunOptions = {}) {
  const root = workspace();
  if (!root) return notifyInfo("Ouvrez un dossier avant de lancer les tests.");
  if (!testFiles().length && !opts.file) await discoverTests();
  const fws = opts.file ? [opts.file.framework] : frameworks();
  if (!fws.length) return notifyInfo("Aucun framework de test détecté (vitest, jest, pytest, PHPUnit, Pest, cargo, Maven, Gradle).");
  for (const fw of fws) await runFramework(root, fw, opts);
}

async function ensureDir(root: string, ...parts: string[]) {
  let dir = root;
  for (const p of parts) {
    await fs.createDir(dir, p).catch(() => {});
    dir = `${dir}${sep(root)}${p}`;
  }
  return dir;
}

async function runFramework(root: string, fw: Framework, opts: RunOptions) {
  const dir = await ensureDir(root, ".atlas", "tests");
  // Rapports et couverture : jamais suivis par git.
  await fs.writeFile(`${dir}${sep(root)}.gitignore`, "*\n").catch(() => {});
  const report = `${dir}${sep(root)}${fw}.${fw === "jest" ? "json" : "xml"}`;
  const covDir = `${dir}${sep(root)}coverage-${fw}`;
  // Gradle : JaCoCo doit être déclaré dans le build (plugins { jacoco }) pour jacocoTestReport.
  const gradleJacoco =
    fw === "gradle" &&
    opts.coverage &&
    /\bjacoco\b/.test((await fs.readFile(`${root}${sep(root)}build.gradle`).catch(() => "")) + (await fs.readFile(`${root}${sep(root)}build.gradle.kts`).catch(() => "")));
  const noCoverage = fw === "cargo" || (fw === "gradle" && !gradleJacoco);
  if (opts.coverage && fw === "cargo") notifyInfo("Couverture non disponible pour cargo test (cargo llvm-cov n'est pas pris en charge).");
  if (opts.coverage && fw === "gradle" && !gradleJacoco) notifyInfo("Couverture Gradle : ajoutez le plugin « jacoco » au build.gradle (plugins { id 'jacoco' }).");
  // Un rapport resté d'une exécution précédente fausserait les résultats.
  if (fw !== "cargo") await fs.writeFile(report, "").catch(() => {});
  const command = testCommand(
    fw,
    { file: opts.file?.rel, test: opts.test },
    norm(report),
    opts.coverage && !noCoverage ? norm(covDir) : undefined,
    await launcherOf(root, fw),
    opts.debugPort,
  );
  const started = Date.now();
  const targets = targetsOf(fw, opts);
  for (const [file, t] of targets) setOutcomes(testKey(file.path, t.name), { status: "running" });

  let profile = await defaultProfile();
  if (profile?.id === "wsl") profile = (await loadProfiles()).find((p) => p.id !== "wsl") ?? profile;
  let output = "";
  let debugReady = opts.onDebugReady;
  openTerminal({
    title: `Tests : ${opts.test?.name ?? opts.file?.rel.split("/").pop() ?? fw}`,
    cwd: root,
    shell: profile ? { program: profile.program, args: commandArgs(profile.id, command) } : undefined,
    onOutput: (data) => {
      if (output.length < 2_000_000) output += data;
      // Surefire et Gradle annoncent le port JDWP avant d'attendre le débogueur.
      if (debugReady && /Listening for transport dt_socket at address/.test(output.slice(-4000))) {
        debugReady();
        debugReady = undefined;
      }
    },
    onExit: (code) => void finished(root, fw, opts, targets, report, covDir, output, code, started),
  });
}

function targetsOf(fw: Framework, opts: RunOptions): [TestFile, TestCase][] {
  const files = opts.file ? [opts.file] : testFiles().filter((f) => f.framework === fw);
  return files.flatMap((f) => (opts.test ? [opts.test] : f.tests).map((t) => [f, t] as [TestFile, TestCase]));
}

/** Wrapper du projet (mvnw, gradlew) s'il existe, sinon la commande du PATH. */
async function launcherOf(root: string, fw: Framework): Promise<string | undefined> {
  if (!isJava(fw)) return undefined;
  const names = (await fs.listDir(root).catch(() => [])).map((e) => e.name);
  const windows = /win/i.test(navigator.platform);
  return fw === "maven" ? mavenCommand(names, windows) : gradleCommand(names, windows);
}

async function finished(
  root: string,
  fw: Framework,
  opts: RunOptions,
  targets: [TestFile, TestCase][],
  report: string,
  covDir: string,
  output: string,
  code: number | null,
  started: number,
) {
  let results: TestResult[] = [];
  if (fw === "cargo") results = parseCargo(output);
  else if (isJava(fw)) {
    const reports = await invoke<string[]>("junit_reports", { root, sinceMs: started }).catch(() => []);
    results = mergeJavaResults(reports.flatMap(parseJunit));
  }
  else {
    const text = await fs.readFile(report).catch(() => "");
    results = fw === "jest" ? parseJestJson(text) : parseJunit(text);
  }
  const seen = new Set<string>();
  for (const r of results) {
    // Lancé seul, un test laisse les autres marqués « ignorés » par le framework : sans intérêt.
    if (opts.test && r.name !== opts.test.name) continue;
    // Java : la classe du rapport (sans les classes imbriquées « $Inner ») donne le fichier.
    const cls = isJava(fw) && r.suite?.split("$")[0];
    const file = cls
      ? targets.find(([f, t]) => javaClassOf(f.rel) === cls && t.name === r.name)?.[0]
      : r.file
        ? targets.find(([f]) => fileKey(f.path) === fileKey(absoluteFrom(root, r.file!)))?.[0]
        : targets.find(([, t]) => t.name === r.name)?.[0];
    const target = file ?? (opts.file && targets.length ? opts.file : undefined);
    if (!target) continue;
    const key = testKey(target.path, r.name);
    seen.add(key);
    setOutcomes(key, { status: r.status, message: r.message, duration: r.duration });
  }
  // Tests lancés sans résultat (commande en échec, nom introuvable) : statut effacé.
  for (const [f, t] of targets) {
    const key = testKey(f.path, t.name);
    if (!seen.has(key) && outcomes[key]?.status === "running") setOutcomes(key, undefined!);
  }
  publishFailures();
  refreshEditors();

  const failed = results.filter((r) => r.status === "failed").length;
  const passed = results.filter((r) => r.status === "passed").length;
  if (!results.length) notifyWarning(`Tests ${fw} : aucun résultat lu${code ? ` (code ${code})` : ""}. Voir le terminal.`);
  else if (failed) notifyWarning(`Tests ${fw} : ${failed} en échec, ${passed} réussi${passed > 1 ? "s" : ""}.`, [{ label: "Voir les tests", run: () => showSidebar("tests") }]);
  else notifyInfo(`Tests ${fw} : ${passed} réussi${passed > 1 ? "s" : ""}.`);

  if (opts.coverage && isJava(fw)) await loadJavaCoverage(root, fw);
  else if (opts.coverage && fw !== "cargo") await loadCoverage(root, fw, covDir);
}

/** Les tests en échec deviennent des erreurs à la ligne de leur déclaration. */
function publishFailures() {
  const byPath: Record<string, LspDiagnostic[]> = {};
  for (const f of testFiles())
    for (const t of f.tests) {
      const o = outcomes[testKey(f.path, t.name)];
      if (o?.status !== "failed") continue;
      const pos = { line: t.line - 1, character: 0 };
      (byPath[f.path] ??= []).push({
        range: { start: pos, end: pos },
        severity: 1,
        message: `Test en échec : ${t.name}\n${(o.message ?? "").split("\n").slice(0, 12).join("\n")}`,
        source: "tests",
      });
    }
  setTaskDiagnostics(byPath, "tests");
}

export function debugTest(file: TestFile, test: TestCase) {
  if (isJava(file.framework)) {
    // La JVM des tests (Surefire ou Gradle) attend sur un port JDWP ; le débogueur Java s'y attache.
    const port = file.framework === "gradle" ? GRADLE_DEBUG_PORT : 20000 + Math.floor(Math.random() * 30000);
    const attach = () =>
      void startDebugging({
      name: test.name,
      program: file.path,
      type: "java",
      request: "attach",
      // Lancé quand la JVM des tests écoute (voir onDebugReady).
      launch: () => ({ hostName: "127.0.0.1", port, timeout: 30_000 }),
    });
    void runTests({ file, test, debugPort: port, onDebugReady: attach });
    notifyInfo(`Débogage de ${test.name} : compilation puis attente de la JVM des tests…`);
    return;
  }
  if (file.framework !== "pytest")
    return notifyInfo("Le débogage d'un test n'est disponible que pour pytest et JUnit pour l'instant.");
  const id = [file.rel, ...test.suites, test.name].join("::");
  void startDebugging({ program: file.path, launch: (cwd) => ({ module: "pytest", args: [id, "-q"], cwd, justMyCode: false }) });
}

/** Test déclaré à la ligne `line` (ou le plus proche au-dessus) du fichier. */
export function testAt(path: string, line: number): [TestFile, TestCase] | null {
  const file = testFiles().find((f) => fileKey(f.path) === fileKey(path));
  if (!file) return null;
  const test = [...file.tests].reverse().find((t) => t.line <= line);
  return test ? [file, test] : null;
}

export const fileOf = (path: string) => testFiles().find((f) => fileKey(f.path) === fileKey(path)) ?? null;

export function openTest(file: TestFile, test: TestCase) {
  void openFile(file.path, { line: test.line });
}

// ── Couverture ─────────────────────────────────────────────────────────────

async function loadCoverage(root: string, fw: Framework, dir: string) {
  const s = sep(root);
  const php = fw === "phpunit" || fw === "pest";
  const text = await fs.readFile(`${dir}${s}${php ? "clover.xml" : "lcov.info"}`).catch(() => "");
  if (!text) return notifyWarning(`Pas de rapport de couverture ${fw}. ${couvertureAide(fw)}`);
  const parsed = php ? parseClover(text) : parseLcov(text);
  for (const [p, c] of Object.entries(parsed)) coverage[fileKey(absoluteFrom(root, p))] = c;
  setCoverageShown(true);
  refreshEditors();
}

/** Rapports JaCoCo du projet et de ses modules (un niveau) ; sources sous src/main/java ou kotlin. */
async function loadJavaCoverage(root: string, fw: Framework) {
  const s = sep(root);
  const report = fw === "maven" ? ["target", "site", "jacoco", "jacoco.xml"] : ["build", "reports", "jacoco", "test", "jacocoTestReport.xml"];
  const modules = (await fs.listDir(root).catch(() => [])).filter((e) => e.isDir && !e.name.startsWith(".")).map((e) => `${root}${s}${e.name}`);
  let found = 0;
  for (const dir of [root, ...modules]) {
    const text = await fs.readFile([dir, ...report].join(s)).catch(() => "");
    if (!text) continue;
    found++;
    for (const [p, c] of Object.entries(parseJacoco(text)))
      for (const src of ["java", "kotlin"]) coverage[fileKey([dir, "src", "main", src, ...p.split("/")].join(s))] = c;
  }
  if (!found) return notifyWarning(`Pas de rapport JaCoCo (${report.join("/")}). Voir le terminal.`);
  setCoverageShown(true);
  refreshEditors();
}

function couvertureAide(fw: Framework) {
  if (fw === "vitest") return "Installez @vitest/coverage-v8.";
  if (fw === "pytest") return "Installez pytest-cov.";
  if (fw === "jest") return "";
  return "Activez Xdebug ou PCOV.";
}

export function toggleCoverage() {
  if (!Object.keys(coverage).length) return void runTests({ coverage: true });
  setCoverageShown(!coverageShown());
  refreshEditors();
}

export function clearCoverage() {
  coverage = {};
  setCoverageShown(false);
  refreshEditors();
}

// ── Éditeur : marge des tests et couverture ────────────────────────────────

const refresh = StateEffect.define<null>();
function refreshEditors() {
  eachView((v) => v.dispatch({ effects: refresh.of(null) }));
}

class TestMarker extends GutterMarker {
  constructor(readonly status: Status | "none", readonly name: string) {
    super();
  }
  eq(o: TestMarker) {
    return o.status === this.status && o.name === this.name;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-test-marker ${this.status}`;
    const label = { none: "", running: " (en cours)", passed: " (réussi)", failed: " (en échec)", skipped: " (ignoré)" }[this.status];
    el.title = `${this.name}${label}\nClic : lancer · Maj+clic : déboguer`;
    return el;
  }
}

function testsOf(state: EditorState) {
  const path = state.facet(docPath);
  const fw = path ? frameworkOf(path, frameworks()) : null;
  const map = new Map<number, TestCase>();
  if (fw && path) for (const t of parseTests(state.doc.toString(), fw)) map.set(t.line, t);
  return map;
}

/** Tests et couverture du document : recalculés à chaque modification, rafraîchissement et
 * changement d'onglet (le plugin est recréé avec l'état de l'onglet). */
class TestsPlugin {
  tests = new Map<number, TestCase>();
  decorations: DecorationSet = Decoration.none;
  constructor(view: EditorView) {
    this.compute(view.state);
  }
  update(u: ViewUpdate) {
    if (u.docChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))) this.compute(u.state);
  }
  compute(state: EditorState) {
    this.tests = testsOf(state);
    this.decorations = coverageOf(state);
  }
}
const testsPlugin = ViewPlugin.fromClass(TestsPlugin, { decorations: (p) => p.decorations });
const testsIn = (view: EditorView) => view.plugin(testsPlugin)?.tests ?? new Map<number, TestCase>();

const hitLine = Decoration.line({ class: "cm-cov-hit" });
const missLine = Decoration.line({ class: "cm-cov-miss" });

function coverageOf(state: EditorState): DecorationSet {
  const path = state.facet(docPath);
  const cov = coverageShown() && path ? coverage[fileKey(path)] : undefined;
  if (!cov) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  const add = (lines: number[], d: Decoration) => {
    for (const n of lines) if (n >= 1 && n <= state.doc.lines) ranges.push(d.range(state.doc.line(n).from));
  };
  add(cov.hit, hitLine);
  add(cov.missed, missLine);
  return RangeSet.of(ranges, true);
}

function markerAt(view: EditorView, from: number): [TestFile, TestCase] | null {
  const path = view.state.facet(docPath);
  const line = view.state.doc.lineAt(from).number;
  const test = testsIn(view).get(line);
  if (!path || !test) return null;
  const fw = frameworkOf(path, frameworks())!;
  const file = fileOf(path) ?? { path, rel: relativeTo(workspace(), path), framework: fw, tests: [...testsIn(view).values()] };
  return [file, test];
}

editorHooks.extensions.push(
  testsPlugin,
  gutter({
    class: "cm-test-gutter",
    lineMarker(view, block) {
      const path = view.state.facet(docPath);
      const test = testsIn(view).get(view.state.doc.lineAt(block.from).number);
      if (!path || !test) return null;
      return new TestMarker(outcomes[testKey(path, test.name)]?.status ?? "none", test.name);
    },
    lineMarkerChange: (u) => u.docChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh))),
    domEventHandlers: {
      mousedown(view, block, event) {
        const hit = markerAt(view, block.from);
        if (!hit) return false;
        const [file, test] = hit;
        if ((event as MouseEvent).shiftKey) debugTest(file, test);
        else void runTests({ file, test });
        return true;
      },
    },
  }),
);
