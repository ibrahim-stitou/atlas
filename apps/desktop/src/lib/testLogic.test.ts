import { describe, expect, it } from "vitest";
import { detectFrameworks, frameworkOf, parseCargo, parseClover, parseJestJson, parseJunit, parseLcov, parseTests, testCommand } from "./testLogic";

describe("détection", () => {
  it("trouve les frameworks du projet", () => {
    expect(
      detectFrameworks({
        names: ["package.json", "composer.json", "Cargo.toml", "conftest.py"],
        packageJson: '{"devDependencies":{"vitest":"^3"}}',
        composerJson: '{"require-dev":{"pestphp/pest":"^3","phpunit/phpunit":"^11"}}',
      }),
    ).toEqual(["vitest", "pytest", "pest", "cargo"]);
    expect(detectFrameworks({ names: ["package.json"], packageJson: '{"devDependencies":{"jest":"^29"}}' })).toEqual(["jest"]);
  });

  it("associe un fichier à son framework", () => {
    const fw = ["vitest", "pytest", "phpunit", "cargo"] as const;
    expect(frameworkOf("src/a.test.ts", [...fw])).toBe("vitest");
    expect(frameworkOf("tests/test_calc.py", [...fw])).toBe("pytest");
    expect(frameworkOf("tests/Unit/UserTest.php", [...fw])).toBe("phpunit");
    expect(frameworkOf("src/main.ts", [...fw])).toBeNull();
  });
});

describe("découverte des tests", () => {
  it("vitest : describe imbriqués", () => {
    const text = `describe("calc", () => {\n  it("ajoute", () => {});\n  describe('négatifs', () => {\n    test.skip("soustrait", () => {});\n  });\n});\nit("seul", () => {});`;
    expect(parseTests(text, "vitest")).toEqual([
      { name: "ajoute", line: 2, suites: ["calc"] },
      { name: "soustrait", line: 4, suites: ["calc", "négatifs"] },
      { name: "seul", line: 7, suites: [] },
    ]);
  });

  it("pytest, PHPUnit et cargo", () => {
    expect(parseTests("def test_a():\n    pass\n\nclass TestB:\n    def test_c(self):\n        pass\n    def aide(self): pass\n", "pytest")).toEqual([
      { name: "test_a", line: 1, suites: [] },
      { name: "test_c", line: 5, suites: ["TestB"] },
    ]);
    expect(parseTests("class UserTest extends TestCase {\n  public function testCree(): void {}\n  /** @test */\n  public function supprime() {}\n  private function aide() {}\n}", "phpunit").map((t) => t.name)).toEqual(["testCree", "supprime"]);
    expect(parseTests("#[test]\nfn ajoute() {}\nfn aide() {}\n#[tokio::test]\nasync fn reseau() {}", "cargo").map((t) => [t.name, t.line])).toEqual([["ajoute", 2], ["reseau", 5]]);
  });
});

describe("commandes", () => {
  it("cible un test précis", () => {
    const test = { name: "ajoute (1+1)", line: 2, suites: ["calc"] };
    expect(testCommand("vitest", { file: "src/a.test.ts", test }, "C:/t/r.xml")).toBe(
      'npx vitest run "src/a.test.ts" -t "^calc ajoute \\(1\\+1\\)$" --reporter=default --reporter=junit --outputFile.junit="C:/t/r.xml"',
    );
    expect(testCommand("pytest", { file: "tests/test_x.py", test: { name: "test_c", line: 5, suites: ["TestB"] } }, "r.xml")).toBe(
      'python -m pytest "tests/test_x.py::TestB::test_c" --junitxml="r.xml"',
    );
    expect(testCommand("cargo", { test: { name: "ajoute", line: 2, suites: [] } }, "")).toBe("cargo test ajoute");
    expect(testCommand("phpunit", {}, "r.xml", "cov")).toBe('php vendor/bin/phpunit --log-junit "r.xml" --coverage-clover "cov/clover.xml"');
  });
});

describe("résultats", () => {
  it("lit un rapport JUnit (pytest, PHPUnit, vitest)", () => {
    const xml = `<testsuites><testsuite>
      <testcase classname="tests.test_x.TestB" name="test_c" time="0.012"><failure message="assert 1 == 2">AssertionError: assert 1 == 2</failure></testcase>
      <testcase classname="tests.test_x" name="test_a" time="0.001"/>
      <testcase name="testCree" class="Tests\\Unit\\UserTest" file="C:\\p\\tests\\Unit\\UserTest.php" line="2"><skipped/></testcase>
      <testcase classname="src/a.test.ts" name="calc &gt; ajoute" time="0"></testcase>
    </testsuite></testsuites>`;
    expect(parseJunit(xml)).toEqual([
      { file: "tests/test_x.py", name: "test_c", status: "failed", message: "AssertionError: assert 1 == 2", duration: 12, suite: "tests.test_x.TestB" },
      { file: "tests/test_x.py", name: "test_a", status: "passed", message: undefined, duration: 1, suite: "tests.test_x" },
      { file: "C:\\p\\tests\\Unit\\UserTest.php", name: "testCree", status: "skipped", message: undefined, duration: undefined, suite: "Tests\\Unit\\UserTest" },
      { file: "src/a.test.ts", name: "ajoute", status: "passed", message: undefined, duration: 0, suite: "src/a.test.ts" },
    ]);
  });

  it("lit jest et cargo", () => {
    const json = JSON.stringify({ testResults: [{ name: "C:/p/a.test.js", assertionResults: [{ title: "ajoute", status: "failed", failureMessages: ["Expected 2"], duration: 3 }] }] });
    expect(parseJestJson(json)).toEqual([{ file: "C:/p/a.test.js", name: "ajoute", status: "failed", message: "Expected 2", duration: 3 }]);
    const out = "running 2 tests\ntest calc::tests::ajoute ... ok\ntest calc::tests::divise ... FAILED\n\nfailures:\n\n---- calc::tests::divise stdout ----\nthread panicked at src/calc.rs:9:5:\ndivision par zéro\n\nfailures:\n    calc::tests::divise\n";
    expect(parseCargo(out)).toEqual([
      { name: "ajoute", status: "passed" },
      { name: "divise", status: "failed", message: "thread panicked at src/calc.rs:9:5:\ndivision par zéro" },
    ]);
  });
});

describe("couverture", () => {
  it("lit LCOV et Clover", () => {
    expect(parseLcov("TN:\nSF:src/a.ts\nDA:1,3\nDA:2,0\nend_of_record\n")).toEqual({ "src/a.ts": { hit: [1], missed: [2] } });
    const clover = '<coverage><project><file name="C:\\p\\app\\A.php"><line num="5" type="method" count="1"/><line num="6" type="stmt" count="1"/><line num="7" type="stmt" count="0"/></file></project></coverage>';
    expect(parseClover(clover)).toEqual({ "C:\\p\\app\\A.php": { hit: [6], missed: [7] } });
  });
});
