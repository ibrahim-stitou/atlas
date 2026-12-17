// Logique pure des tests : découverte, commandes, lecture des résultats et de la couverture.

export type Framework = "vitest" | "jest" | "pytest" | "phpunit" | "pest" | "cargo" | "maven" | "gradle";

/** JUnit (Java, Kotlin) : lancé par Maven (Surefire) ou Gradle. */
export const isJava = (fw: Framework) => fw === "maven" || fw === "gradle";

export interface TestCase {
  name: string;
  /** Ligne (1 à n) de la déclaration. */
  line: number;
  /** Suites englobantes (describe, classe), de l'extérieur vers l'intérieur. */
  suites: string[];
}

export type Status = "passed" | "failed" | "skipped" | "running";

export interface TestResult {
  /** Chemin tel que rapporté (absolu ou relatif), ou absent. */
  file?: string;
  name: string;
  status: Exclude<Status, "running">;
  message?: string;
  /** Millisecondes. */
  duration?: number;
  /** Classe du rapport JUnit (classname), pour les tests Java. */
  suite?: string;
}

// ── Détection ──────────────────────────────────────────────────────────────

export interface ProjectFiles {
  names: string[];
  packageJson?: string | null;
  composerJson?: string | null;
}

export function detectFrameworks(p: ProjectFiles): Framework[] {
  const out: Framework[] = [];
  const pkg = safeJson(p.packageJson);
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if (deps.vitest) out.push("vitest");
  else if (deps.jest) out.push("jest");
  const has = (n: string) => p.names.includes(n);
  if (has("pytest.ini") || has("conftest.py") || has("pyproject.toml") || has("setup.cfg") || has("tox.ini")) out.push("pytest");
  const composer = safeJson(p.composerJson);
  const cdeps = { ...composer?.require, ...composer?.["require-dev"] };
  if (cdeps["pestphp/pest"]) out.push("pest");
  else if (cdeps["phpunit/phpunit"] || has("phpunit.xml") || has("phpunit.xml.dist")) out.push("phpunit");
  if (has("Cargo.toml")) out.push("cargo");
  if (has("pom.xml")) out.push("maven");
  else if (has("build.gradle") || has("build.gradle.kts")) out.push("gradle");
  return out;
}

function safeJson(text?: string | null): any {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Framework qui gère ce fichier de test, ou null. */
export function frameworkOf(path: string, frameworks: Framework[]): Framework | null {
  const name = path.replace(/\\/g, "/").split("/").pop() ?? "";
  const js = /\.(test|spec)\.[cm]?[jt]sx?$/.test(name);
  if (js) return frameworks.find((f) => f === "vitest" || f === "jest") ?? null;
  if (/^test_.*\.py$|_test\.py$/.test(name)) return frameworks.includes("pytest") ? "pytest" : null;
  if (/Test\.php$/.test(name)) return frameworks.find((f) => f === "pest" || f === "phpunit") ?? null;
  if (name.endsWith(".rs")) return frameworks.includes("cargo") ? "cargo" : null;
  if (/^[A-Z]\w*(Test|Tests|IT|TestCase)\.(java|kt)$/.test(name) || (/^Test[A-Z]\w*\.(java|kt)$/.test(name)))
    return frameworks.find(isJava) ?? null;
  return null;
}

// ── Découverte dans le texte ───────────────────────────────────────────────

const STR = String.raw`(["'\x60])((?:\\.|(?!\1).)*)\1`;

/** Tests déclarés dans le texte d'un fichier. */
export function parseTests(text: string, framework: Framework): TestCase[] {
  const lines = text.split(/\r?\n/);
  const out: TestCase[] = [];
  // Pile (indentation, nom) des suites ouvertes.
  const stack: { indent: number; name: string }[] = [];
  const indentOf = (l: string) => l.length - l.trimStart().length;
  const enter = (indent: number) => {
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
  };
  let attrTest = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const indent = indentOf(l);
    let m: RegExpExecArray | null;
    switch (framework) {
      case "vitest":
      case "jest":
      case "pest": {
        enter(indent);
        if ((m = new RegExp(String.raw`^\s*(?:describe|suite)(?:\.\w+)*\(\s*${STR}`).exec(l))) stack.push({ indent, name: m[2] });
        else if ((m = new RegExp(String.raw`^\s*(?:it|test)(?:\.(?:only|skip|todo|concurrent|fails))*\(\s*${STR}`).exec(l)))
          out.push({ name: m[2], line: i + 1, suites: stack.map((s) => s.name) });
        break;
      }
      case "pytest": {
        enter(indent);
        if ((m = /^\s*class\s+(Test\w*)/.exec(l))) stack.push({ indent, name: m[1] });
        else if ((m = /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/.exec(l))) out.push({ name: m[1], line: i + 1, suites: stack.map((s) => s.name) });
        break;
      }
      case "phpunit": {
        if (/@test\b|#\[Test\]/.test(l)) attrTest = true;
        if ((m = /^\s*class\s+(\w+)/.exec(l))) stack.splice(0, stack.length, { indent, name: m[1] });
        else if ((m = /^\s*(?:public\s+)?function\s+(\w+)\s*\(/.exec(l))) {
          if (m[1].startsWith("test") || attrTest) out.push({ name: m[1], line: i + 1, suites: stack.map((s) => s.name) });
          attrTest = false;
        }
        break;
      }
      case "maven":
      case "gradle": {
        // Classes imbriquées (@Nested) d'après l'indentation, méthodes annotées @Test et apparentées.
        const code = l.replace(/^\s*(?:@[\w.]+(?:\([^)]*\))?\s*)+/, (ann) => {
          if (/@(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate|Property|org\.junit\.(?:jupiter\.api\.)?Test)\b/.test(ann)) attrTest = true;
          return " ".repeat(indent);
        });
        if (!code.trim() || /^\s*\/[/*]|^\s*\*/.test(code)) break;
        enter(indent);
        if ((m = /^\s*(?:(?:public|protected|private|static|final|abstract|open|inner|internal|data)\s+)*class\s+(\w+)/.exec(code))) {
          stack.push({ indent, name: m[1] });
          attrTest = false;
        } else if ((m = /^\s*(?:(?:public|protected|private|static|final|override|suspend|internal)\s+)*(?:fun\s+(?:`([^`]+)`|(\w+))|(?:<[^>]*>\s*)?[\w<>[\],.?]+\s+(\w+))\s*\(/.exec(code))) {
          const name = m[1] ?? m[2] ?? m[3];
          // JUnit 3 : méthodes publiques « testXxx » sans annotation.
          if (attrTest || /^\s*public\s+void\s+test\w*\s*\(/.test(code)) out.push({ name, line: i + 1, suites: stack.map((s) => s.name) });
          attrTest = false;
        }
        break;
      }
      case "cargo": {
        if (/^\s*#\[(?:tokio::)?test\b/.test(l)) attrTest = true;
        else if ((m = /^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/.exec(l))) {
          if (attrTest) out.push({ name: m[1], line: i + 1, suites: [] });
          attrTest = false;
        }
        break;
      }
    }
  }
  return out;
}

// ── Commandes ──────────────────────────────────────────────────────────────

export interface RunTarget {
  /** Chemin relatif à la racine, avec des « / ». */
  file?: string;
  test?: TestCase;
}

/** Nom complet de la classe d'un fichier de test : src/test/java/com/x/FooTest.java → com.x.FooTest. */
export function javaClassOf(rel: string): string {
  const path = rel.replace(/\\/g, "/").replace(/\.(java|kt)$/, "");
  const m = /(?:^|\/)src\/[^/]+\/(?:java|kotlin)\/(.+)$/.exec(path);
  return (m ? m[1] : path.split("/").pop()!).replace(/\//g, ".");
}

/** Méthode d'un nom de test JUnit : « should()  », « should(String)[2] », « [1] a » restent rattachés à la méthode. */
export const javaMethodOf = (name: string) => /^([\w$]+)\(.*\)(?:\[\d+\])?$/.exec(name)?.[1] ?? name;

/** Rapports JUnit de Maven ou Gradle : un résultat par méthode (les cas paramétrés sont fusionnés). */
export function mergeJavaResults(results: TestResult[]): TestResult[] {
  const out = new Map<string, TestResult>();
  for (const r of results) {
    const name = javaMethodOf(r.name);
    const key = `${r.suite ?? ""}#${name}`;
    const prev = out.get(key);
    if (!prev) out.set(key, { ...r, name, file: undefined });
    else {
      if (r.status === "failed" && prev.status !== "failed") Object.assign(prev, { status: "failed", message: r.message });
      else if (prev.status === "skipped" && r.status === "passed") prev.status = "passed";
      if (r.duration != null) prev.duration = (prev.duration ?? 0) + r.duration;
    }
  }
  return [...out.values()];
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const q = (s: string) => `"${s.replace(/"/g, '\\"')}"`;

/** Ligne de commande qui lance la cible et écrit le rapport dans `report`. */
/** JaCoCo pour la couverture des tests Maven (greffon appelé par ses coordonnées, sans modifier le pom). */
export const JACOCO = "org.jacoco:jacoco-maven-plugin:0.8.16";
/** Port JDWP de `gradle test --debug-jvm` (fixe). */
export const GRADLE_DEBUG_PORT = 5005;

/**
 * Commande de test. Java : `coverage` (non vide) ajoute JaCoCo ; `debugPort` suspend la JVM des
 * tests jusqu'à ce qu'un débogueur s'y attache.
 */
export function testCommand(fw: Framework, target: RunTarget, report: string, coverage?: string, launcher?: string, debugPort?: number): string {
  const { file, test } = target;
  const cls = file && javaClassOf(file);
  switch (fw) {
    case "vitest":
      return [
        "npx vitest run",
        file && q(file),
        test && `-t ${q(`^${escapeRegex([...test.suites, test.name].join(" "))}$`)}`,
        "--reporter=default --reporter=junit",
        `--outputFile.junit=${q(report)}`,
        coverage && `--coverage.enabled --coverage.reportOnFailure --coverage.reporter=lcov --coverage.reportsDirectory=${q(coverage)}`,
      ].filter(Boolean).join(" ");
    case "jest":
      return [
        "npx jest",
        file && q(file),
        test && `-t ${q(`^${escapeRegex([...test.suites, test.name].join(" "))}$`)}`,
        `--json --outputFile=${q(report)}`,
        coverage && `--coverage --coverageReporters=lcov --coverageDirectory=${q(coverage)}`,
      ].filter(Boolean).join(" ");
    case "pytest":
      return [
        "python -m pytest",
        file && q(test ? [file, ...test.suites, test.name].join("::") : file),
        `--junitxml=${q(report)}`,
        coverage && `--cov --cov-report=lcov:${q(`${coverage}/lcov.info`)}`,
      ].filter(Boolean).join(" ");
    case "phpunit":
    case "pest":
      return [
        fw === "pest" ? "php vendor/bin/pest" : "php vendor/bin/phpunit",
        test && `--filter ${q(fw === "pest" ? escapeRegex(test.name) : `${test.name}$`)}`,
        file && q(file),
        `--log-junit ${q(report)}`,
        coverage && `--coverage-clover ${q(`${coverage}/clover.xml`)}`,
      ].filter(Boolean).join(" ");
    case "cargo":
      // Pas de rapport : la sortie est lue directement. Le filtre est une sous-chaîne du chemin du test.
      return test ? `cargo test ${test.name}` : "cargo test";
    case "maven": {
      // Rapports dans target/surefire-reports de chaque module ; `report` n'est pas utilisé.
      const simple = cls?.split(".").pop();
      // « * » plutôt que « $ » pour les classes imbriquées : « $ » serait remplacé par le shell.
      const sel = simple && (test ? `${[simple, ...test.suites.slice(1)].join("*")}#${test.name}` : simple);
      return [
        launcher ?? "mvn",
        coverage && `${JACOCO}:prepare-agent`,
        "test",
        coverage && `${JACOCO}:report`,
        sel && q(`-Dtest=${sel}`),
        // Entre guillemets : PowerShell coupe un argument -D contenant un point.
        sel && q("-Dsurefire.failIfNoSpecifiedTests=false"),
        "-DtrimStackTrace=true",
        // Un seul processus de test, en attente du débogueur.
        debugPort && q(`-Dmaven.surefire.debug=-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=localhost:${debugPort}`),
        // Le rapport JaCoCo est écrit même si des tests échouent.
        coverage && q("-Dmaven.test.failure.ignore=true"),
      ].filter(Boolean).join(" ");
    }
    case "gradle": {
      // cleanTest : sans lui, Gradle saute les tests déjà passés (UP-TO-DATE) et n'écrit aucun rapport.
      const sel = cls && (test ? `${[cls, ...test.suites.slice(1)].join("*")}.${test.name}` : cls);
      return [launcher ?? "gradle", "cleanTest test", sel && `--tests ${q(sel)}`, debugPort && "--debug-jvm", coverage && "jacocoTestReport", "--continue"].filter(Boolean).join(" ");
    }
  }
}

// ── Résultats ──────────────────────────────────────────────────────────────

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]) : undefined;
};
const unescapeXml = (s: string) =>
  s.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");

/** Rapport JUnit (pytest, PHPUnit, Pest, vitest). */
export function parseJunit(xml: string): TestResult[] {
  const out: TestResult[] = [];
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const tag = m[1];
    const body = m[2] ?? "";
    const classname = attr(tag, "classname") ?? attr(tag, "class") ?? "";
    let file = attr(tag, "file");
    let name = attr(tag, "name") ?? "";
    // vitest : « suite > test » ; Pest : « it does something » parfois préfixé.
    if (name.includes(" > ")) name = name.split(" > ").pop()!;
    // pytest : classname « tests.test_x.TestCls » → tests/test_x.py
    if (!file && classname && /^[\w.]+$/.test(classname) && !classname.includes("\\")) {
      const parts = classname.split(".");
      while (parts.length > 1 && /^[A-Z]/.test(parts[parts.length - 1])) parts.pop();
      file = parts.join("/") + ".py";
    } else if (!file && /[\\/]|\.\w+$/.test(classname)) file = classname;
    const failure = /<(failure|error)\b([^>]*)>([\s\S]*?)<\/\1>|<(failure|error)\b([^>]*)\/>/.exec(body);
    const skipped = /<skipped\b/.test(body);
    const time = attr(tag, "time");
    out.push({
      file,
      name,
      status: failure ? "failed" : skipped ? "skipped" : "passed",
      message: failure ? unescapeXml((failure[3] ?? "").trim() || attr(failure[2] ?? failure[5] ?? "", "message") || "Échec") : undefined,
      duration: time ? Math.round(+time * 1000) : undefined,
      suite: classname || undefined,
    });
  }
  return out;
}

/** Rapport JSON de Jest. */
export function parseJestJson(json: string): TestResult[] {
  const data = safeJson(json);
  const out: TestResult[] = [];
  for (const file of data?.testResults ?? [])
    for (const a of file.assertionResults ?? [])
      out.push({
        file: file.name,
        name: a.title,
        status: a.status === "passed" ? "passed" : a.status === "failed" ? "failed" : "skipped",
        message: a.failureMessages?.length ? a.failureMessages.join("\n") : undefined,
        duration: a.duration ?? undefined,
      });
  return out;
}

/** Sortie texte de `cargo test`. */
export function parseCargo(output: string): TestResult[] {
  const text = output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");
  const out: TestResult[] = [];
  for (const m of text.matchAll(/^test (\S+) \.\.\. (ok|FAILED|ignored)/gm))
    out.push({ name: m[1].split("::").pop()!, status: m[2] === "ok" ? "passed" : m[2] === "FAILED" ? "failed" : "skipped" });
  for (const m of text.matchAll(/^---- (\S+) stdout ----\n([\s\S]*?)(?=\n---- |\nfailures:|\n\n\S)/gm)) {
    const r = out.find((x) => x.name === m[1].split("::").pop() && x.status === "failed");
    if (r) r.message = m[2].trim();
  }
  return out;
}

// ── Couverture ─────────────────────────────────────────────────────────────

export interface FileCoverage {
  hit: number[];
  missed: number[];
}

/** Rapport XML de JaCoCo : « paquet/Fichier.java » → lignes couvertes (ci > 0) et manquées. */
export function parseJacoco(xml: string): Record<string, FileCoverage> {
  const out: Record<string, FileCoverage> = {};
  for (const pkg of xml.matchAll(/<package\b([^>]*)>([\s\S]*?)<\/package>/g)) {
    const dir = attr(pkg[1], "name") ?? "";
    for (const f of pkg[2].matchAll(/<sourcefile\b([^>]*)>([\s\S]*?)<\/sourcefile>/g)) {
      const name = attr(f[1], "name");
      if (!name) continue;
      const cov: FileCoverage = (out[dir ? `${dir}/${name}` : name] ??= { hit: [], missed: [] });
      for (const l of f[2].matchAll(/<line\b([^>]*)\/>/g)) {
        const nr = Number(attr(l[1], "nr"));
        if (Number(attr(l[1], "ci")) > 0) cov.hit.push(nr);
        else if (Number(attr(l[1], "mi")) > 0) cov.missed.push(nr);
      }
    }
  }
  return out;
}

/** LCOV : SF (fichier) et DA (ligne, nombre de passages). */
export function parseLcov(text: string): Record<string, FileCoverage> {
  const out: Record<string, FileCoverage> = {};
  let cur: FileCoverage | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("SF:")) cur = out[line.slice(3).trim()] ??= { hit: [], missed: [] };
    else if (cur && line.startsWith("DA:")) {
      const [n, count] = line.slice(3).split(",").map(Number);
      (count > 0 ? cur.hit : cur.missed).push(n);
    } else if (line === "end_of_record") cur = null;
  }
  return out;
}

/** Clover (PHPUnit) : <file name="…"> puis <line num="…" type="stmt" count="…"/>. */
export function parseClover(xml: string): Record<string, FileCoverage> {
  const out: Record<string, FileCoverage> = {};
  for (const f of xml.matchAll(/<file\b([^>]*)>([\s\S]*?)<\/file>/g)) {
    const name = attr(f[1], "path") ?? attr(f[1], "name");
    if (!name) continue;
    const cov: FileCoverage = (out[name] ??= { hit: [], missed: [] });
    for (const l of f[2].matchAll(/<line\b([^>]*)\/>/g)) {
      const num = Number(attr(l[1], "num"));
      const count = Number(attr(l[1], "count"));
      if (attr(l[1], "type") === "method") continue;
      (count > 0 ? cov.hit : cov.missed).push(num);
    }
  }
  return out;
}
