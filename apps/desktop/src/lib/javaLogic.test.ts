import { describe, expect, it } from "vitest";
import { gradleCommand, gradleTasks, isSpringBoot, isWar, mavenCommand, mavenTasks, parseProblems } from "./taskLogic";
import { detectFrameworks, frameworkOf, javaClassOf, javaMethodOf, mergeJavaResults, parseJunit, parseTests, testCommand, parseJacoco } from "./testLogic";
import { extensionOf, languageName, loadLanguage } from "./languages";
import { fileIcon } from "./fileIcons";

const BOOT_POM = `<project>
  <packaging>jar</packaging>
  <build><plugins><plugin>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-maven-plugin</artifactId>
  </plugin></plugins></build>
</project>`;

describe("Java : tâches Maven et Gradle", () => {
  it("préfère le wrapper du projet", () => {
    expect(mavenCommand(["pom.xml", "mvnw", "mvnw.cmd"], true)).toBe(".\\mvnw.cmd");
    expect(mavenCommand(["pom.xml", "mvnw", "mvnw.cmd"], false)).toBe("./mvnw");
    expect(mavenCommand(["pom.xml"], true)).toBe("mvn");
    expect(gradleCommand(["build.gradle", "gradlew", "gradlew.bat"], true)).toBe(".\\gradlew.bat");
    expect(gradleCommand(["build.gradle.kts"], false)).toBe("gradle");
  });

  it("propose spring-boot:run pour un projet Spring Boot", () => {
    expect(isSpringBoot(BOOT_POM)).toBe(true);
    const tasks = mavenTasks(BOOT_POM, "./mvnw");
    expect(tasks[0]).toMatchObject({ label: "spring-boot:run", command: "./mvnw spring-boot:run", source: "maven" });
    expect(tasks.find((t) => t.isDefault)).toMatchObject({ label: "compile", group: "build" });
    expect(tasks.find((t) => t.group === "test")?.command).toBe("./mvnw test");
    expect(mavenTasks("<project/>", "mvn").some((t) => t.label === "spring-boot:run")).toBe(false);
  });

  it("reconnaît les serveurs d'applications Jakarta EE", () => {
    const pom = "<project><packaging>war</packaging><build><plugins><plugin><artifactId>jetty-ee10-maven-plugin</artifactId></plugin></plugins></build></project>";
    expect(isWar(pom)).toBe(true);
    expect(mavenTasks(pom, "mvn").map((t) => t.label)).toContain("jetty:run");
  });

  it("propose bootRun pour Gradle avec Spring Boot", () => {
    const build = `plugins {\n  id 'java'\n  id 'org.springframework.boot' version '3.4.0'\n  id 'war'\n}`;
    const labels = gradleTasks(build, "./gradlew").map((t) => t.label);
    expect(labels[0]).toBe("bootRun");
    expect(labels).toContain("war");
    expect(gradleTasks("plugins { application }", "gradle")[0].label).toBe("run");
  });

  it("lit les erreurs de Maven, javac et Kotlin", () => {
    const out = [
      "[INFO] Compiling 3 source files",
      "[ERROR] /C:/p/demo/src/main/java/com/x/App.java:[12,17] cannot find symbol",
      "[WARNING] /home/me/demo/src/main/java/com/x/Old.java:[3,8] [deprecation] Date in java.util has been deprecated",
      "src/main/java/com/x/Svc.java:7: error: ';' expected",
      "        int a = 1",
      "                 ^",
      "e: file:///home/me/demo/src/main/kotlin/App.kt:4:9 Unresolved reference: foo",
    ].join("\n");
    expect(parseProblems(out)).toEqual([
      { file: "C:/p/demo/src/main/java/com/x/App.java", line: 12, column: 17, severity: "error", message: "cannot find symbol", source: "maven" },
      { file: "/home/me/demo/src/main/java/com/x/Old.java", line: 3, column: 8, severity: "warning", message: "[deprecation] Date in java.util has been deprecated", source: "maven" },
      { file: "src/main/java/com/x/Svc.java", line: 7, column: 18, severity: "error", message: "';' expected", source: "javac" },
      { file: "/home/me/demo/src/main/kotlin/App.kt", line: 4, column: 9, severity: "error", message: "Unresolved reference: foo", source: "kotlin" },
    ]);
  });
});

describe("Java : tests JUnit", () => {
  it("détecte Maven ou Gradle et les fichiers de test", () => {
    expect(detectFrameworks({ names: ["pom.xml", "mvnw"] })).toEqual(["maven"]);
    expect(detectFrameworks({ names: ["build.gradle.kts"] })).toEqual(["gradle"]);
    expect(frameworkOf("src/test/java/com/x/AppTests.java", ["maven"])).toBe("maven");
    expect(frameworkOf("src/test/java/com/x/OrderIT.java", ["gradle"])).toBe("gradle");
    expect(frameworkOf("src/test/kotlin/com/x/AppTest.kt", ["gradle"])).toBe("gradle");
    expect(frameworkOf("src/main/java/com/x/App.java", ["maven"])).toBeNull();
    expect(frameworkOf("src/test/java/com/x/AppTest.java", ["vitest"])).toBeNull();
  });

  it("trouve les méthodes @Test, les classes @Nested et JUnit 3", () => {
    const src = `package com.x;

import org.junit.jupiter.api.*;

@SpringBootTest
class OrderServiceTest {
    @Autowired
    private OrderService service;

    @Test
    void createsOrder() {
        assertEquals(1, service.count());
    }

    @ParameterizedTest
    @ValueSource(strings = {"a", "b"})
    public void acceptsCodes(String code) {}

    void helper() {}

    @Nested
    class WhenEmpty {
        @Test @DisplayName("rejects") void rejectsPayment() throws Exception {}
    }

    @Test
    void afterNested() {}
}
`;
    expect(parseTests(src, "maven")).toEqual([
      { name: "createsOrder", line: 11, suites: ["OrderServiceTest"] },
      { name: "acceptsCodes", line: 17, suites: ["OrderServiceTest"] },
      { name: "rejectsPayment", line: 23, suites: ["OrderServiceTest", "WhenEmpty"] },
      { name: "afterNested", line: 27, suites: ["OrderServiceTest"] },
    ]);
    expect(parseTests("public class LegacyTest extends TestCase {\n  public void testSum() {}\n  public void setUp() {}\n}", "maven")).toEqual([
      { name: "testSum", line: 2, suites: ["LegacyTest"] },
    ]);
    expect(parseTests("class AppTest {\n    @Test\n    fun `adds numbers`() {}\n}", "gradle")).toEqual([{ name: "adds numbers", line: 3, suites: ["AppTest"] }]);
  });

  it("construit les commandes Maven et Gradle", () => {
    const file = "src/test/java/com/x/OrderServiceTest.java";
    expect(javaClassOf(file)).toBe("com.x.OrderServiceTest");
    expect(javaClassOf("core\\src\\test\\kotlin\\a\\BTest.kt")).toBe("a.BTest");
    const test = { name: "rejectsPayment", line: 23, suites: ["OrderServiceTest", "WhenEmpty"] };
    expect(testCommand("maven", {}, "r", undefined, "./mvnw")).toBe("./mvnw test -DtrimStackTrace=true");
    expect(testCommand("maven", { file, test }, "r", undefined, "mvn")).toBe(
      'mvn test "-Dtest=OrderServiceTest*WhenEmpty#rejectsPayment" "-Dsurefire.failIfNoSpecifiedTests=false" -DtrimStackTrace=true',
    );
    expect(testCommand("gradle", { file, test }, "r", undefined, "gradle")).toBe('gradle cleanTest test --tests "com.x.OrderServiceTest*WhenEmpty.rejectsPayment" --continue');
    expect(testCommand("gradle", { file }, "r", undefined, "./gradlew")).toBe('./gradlew cleanTest test --tests "com.x.OrderServiceTest" --continue');
  });

  it("fusionne les résultats des rapports Surefire et Gradle", () => {
    const xml = `<testsuite name="com.x.OrderServiceTest">
  <testcase name="createsOrder()" classname="com.x.OrderServiceTest" time="0.12"/>
  <testcase name="acceptsCodes(String)[1]" classname="com.x.OrderServiceTest" time="0.01"/>
  <testcase name="acceptsCodes(String)[2]" classname="com.x.OrderServiceTest" time="0.01"><failure message="expected: &lt;1&gt;"><![CDATA[org.opentest4j.AssertionFailedError]]></failure></testcase>
  <testcase name="rejectsPayment" classname="com.x.OrderServiceTest$WhenEmpty" time="0"><skipped/></testcase>
</testsuite>`;
    expect(javaMethodOf("acceptsCodes(String)[2]")).toBe("acceptsCodes");
    expect(mergeJavaResults(parseJunit(xml))).toEqual([
      { name: "createsOrder", status: "passed", duration: 120, suite: "com.x.OrderServiceTest", file: undefined, message: undefined },
      { name: "acceptsCodes", status: "failed", duration: 20, suite: "com.x.OrderServiceTest", file: undefined, message: "org.opentest4j.AssertionFailedError" },
      { name: "rejectsPayment", status: "skipped", duration: 0, suite: "com.x.OrderServiceTest$WhenEmpty", file: undefined, message: undefined },
    ]);
  });
});

describe("Java : éditeur", () => {
  it("colore les fichiers de l'écosystème Java", () => {
    expect(languageName("App.java")).toBe("Java");
    expect(languageName("pom.xml")).toBe("XML");
    expect(languageName("application.yml")).toBe("YAML");
    expect(languageName("application.properties")).toBe("Properties");
    expect(languageName("build.gradle")).toBe("Groovy");
    expect(languageName("build.gradle.kts")).toBe("Kotlin");
    expect(languageName("index.jsp")).toBe("JSP");
    expect(extensionOf("web.xml")).toBe("xml");
    expect(fileIcon("pom.xml").kind).toBe("package");
    expect(fileIcon("mvnw").kind).toBe("shell");
  });

  it("charge les grammaires", async () => {
    for (const f of ["A.java", "pom.xml", "application.yml", "app.properties", "build.gradle", "build.gradle.kts", "index.jsp"])
      expect(await loadLanguage(f), f).toBeTruthy();
  });
});

describe("tests Java : débogage et couverture", () => {
  const t = { name: "adds", line: 5, suites: ["CalcTests"] };
  it("suspend la JVM des tests sur le port du débogueur", () => {
    const mvn = testCommand("maven", { file: "src/test/java/com/x/CalcTests.java", test: t }, "", undefined, "mvn", 40123);
    expect(mvn).toContain('"-Dmaven.surefire.debug=-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=localhost:40123"');
    expect(testCommand("gradle", { file: "src/test/java/com/x/CalcTests.java", test: t }, "", undefined, "gradle", 5005)).toContain("--debug-jvm");
  });

  it("ajoute JaCoCo sans modifier le build", () => {
    const mvn = testCommand("maven", {}, "", "cov", "mvn");
    expect(mvn).toMatch(/^mvn org\.jacoco:jacoco-maven-plugin:[\d.]+:prepare-agent test org\.jacoco:jacoco-maven-plugin:[\d.]+:report /);
    expect(mvn).toContain('"-Dmaven.test.failure.ignore=true"');
    expect(testCommand("gradle", {}, "", "cov", "gradle")).toContain("jacocoTestReport");
  });

  it("lit un rapport JaCoCo", () => {
    const xml = `<report name="demo"><package name="com/x"><class name="com/x/Calc"/><sourcefile name="Calc.java">
      <line nr="3" mi="0" ci="2" mb="0" cb="0"/><line nr="5" mi="4" ci="0" mb="0" cb="0"/><line nr="6" mi="0" ci="0" mb="0" cb="0"/>
      </sourcefile></package></report>`;
    expect(parseJacoco(xml)).toEqual({ "com/x/Calc.java": { hit: [3], missed: [5] } });
  });
});

describe("sources des bibliothèques (jdt://)", () => {
  it("donne un nom lisible au fichier du cache", async () => {
    const { classFileName } = await import("./uri");
    expect(
      classFileName(
        "jdt://contents/spring-boot-3.5.16.jar/org.springframework.boot/SpringApplication.class?=demo/%5C/C:%5C/m2%5C/spring-boot-3.5.16.jar=/maven.pomderived=/true=/%3Corg.springframework.boot%28SpringApplication.class",
      ),
    ).toBe("spring-boot-3.5.16.jar/org.springframework.boot.SpringApplication.java");
    expect(classFileName("jdt://contents/rt.jar/java.lang/String.class")).toBe("rt.jar/java.lang.String.java");
  });
});

describe("Spring Initializr", () => {
  const meta = {
    type: { default: "maven-project", values: [{ id: "maven-project", name: "Maven" }, { id: "gradle-build", name: "Gradle Config" }] },
    dependencies: { values: [{ name: "Web", values: [{ id: "web", name: "Spring Web" }, { id: "webflux", name: "Reactive Web" }] }, { name: "SQL", values: [{ id: "data-jpa", name: "JPA" }] }] },
  };
  it("lit le catalogue", async () => {
    const { options, dependencies } = await import("./springLogic");
    expect(options(meta, "type")).toEqual({ default: "maven-project", values: [{ id: "maven-project", name: "Maven" }, { id: "gradle-build", name: "Gradle Config" }] });
    expect(dependencies(meta).map((d) => d.id)).toEqual(["web", "webflux", "data-jpa"]);
  });
  it("valide les dépendances saisies", async () => {
    const { dependencies, parseDependencies } = await import("./springLogic");
    expect(parseDependencies("Web, data-jpa;; foo web", dependencies(meta))).toEqual({ ids: ["web", "data-jpa"], unknown: ["foo"] });
  });
  it("construit la requête de starter.zip", async () => {
    const { initializrQuery, packageName } = await import("./springLogic");
    expect(packageName("com.Example", "my-app")).toBe("com.example.myapp");
    expect(packageName("org.acme", "2fa")).toBe("org.acme._2fa");
    const q = new URLSearchParams(
      initializrQuery({ type: "maven-project", language: "java", bootVersion: "3.5.6", groupId: "com.example", artifactId: "my-app", javaVersion: "21", packaging: "war", dependencies: ["web", "data-jpa"] }),
    );
    expect(Object.fromEntries(q)).toMatchObject({ packageName: "com.example.myapp", name: "my-app", packaging: "war", dependencies: "web,data-jpa" });
  });
});

describe("configuration Spring Boot", () => {
  const props = [{ name: "server.port" }, { name: "server.servlet.context-path" }, { name: "spring.application.name" }];
  it("reconnaît les fichiers de configuration", async () => {
    const { isSpringConfig } = await import("./springLogic");
    expect(isSpringConfig("C:\\p\\src\\main\\resources\\application.properties")).toBe(true);
    expect(isSpringConfig("/p/application-dev.yml")).toBe(true);
    expect(isSpringConfig("/p/bootstrap.yaml")).toBe(true);
    expect(isSpringConfig("/p/config.yml")).toBe(false);
  });
  it("clé d'un .properties", async () => {
    const { propertiesKey } = await import("./springLogic");
    expect(propertiesKey("server.po")).toBe("server.po");
    expect(propertiesKey("server.port=80")).toBeNull();
    expect(propertiesKey("# comm")).toBeNull();
  });
  it("chemin YAML et segments proposés", async () => {
    const { yamlChildren, yamlContext } = await import("./springLogic");
    const lines = ["server:", "  # port", "  servlet:", "    con", "spring:", "  application:", "    name: demo", "  ap"];
    expect(yamlContext(lines, 3, "    con")).toEqual({ parent: "server.servlet", prefix: "con" });
    expect(yamlContext(lines, 7, "  ap")).toEqual({ parent: "spring", prefix: "ap" });
    expect(yamlContext(lines, 6, "    name: de")).toBeNull();
    expect(yamlContext(lines, 7, "  jpa.show")).toEqual({ parent: "spring.jpa", prefix: "show" });
    expect(yamlContext([], 0, "spring.")).toEqual({ parent: "spring", prefix: "" });
    expect(yamlChildren(props, "server").map(([s, p]) => [s, !!p])).toEqual([["port", true], ["servlet", false]]);
    expect(yamlChildren(props, "").map(([s]) => s)).toEqual(["server", "spring"]);
  });
});
