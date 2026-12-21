// Chargement des langages CodeMirror à la demande : un langage n'est téléchargé
// et gardé en mémoire que lorsqu'un fichier de ce type est ouvert.
import { type Extension, Prec } from "@codemirror/state";
import type { LanguageData } from "./extensionsLogic";
import { textmateLanguage } from "./textmate";

type Loader = () => Promise<Extension>;

const loaders: Record<string, { name: string; load: Loader }> = {};

function register(exts: string[], name: string, load: Loader) {
  for (const ext of exts) loaders[ext] = { name, load };
}

/** Coloration de repli : une grammaire apportée par une extension passe devant. */
const fallbacks: Record<string, { name: string; load: Loader }> = {};

function fallback(exts: string[], name: string, load: Loader) {
  for (const ext of exts) fallbacks[ext] = { name, load };
}

/**
 * Emmet : l'abréviation tapée (`ul>li*3`, `m10`) est soulignée avec un aperçu, Tab la développe.
 * En JSX, Emmet ne s'active qu'après « < » pour ne pas gêner le code.
 */
async function emmet(syntax: string): Promise<Extension> {
  const { abbreviationTracker } = await import("@emmetio/codemirror6-plugin");
  // Priorité haute : Tab doit développer l'abréviation avant l'indentation de l'éditeur.
  return Prec.high(abbreviationTracker({ syntax: syntax as never }));
}

register(["js", "mjs", "cjs"], "JavaScript", async () => (await import("@codemirror/lang-javascript")).javascript());
register(["jsx"], "JavaScript JSX", async () => [
  (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  await emmet("jsx"),
]);
register(["ts", "mts", "cts"], "TypeScript", async () =>
  (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
);
register(["tsx"], "TypeScript JSX", async () => [
  (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true }),
  await emmet("tsx"),
]);
register(["rs"], "Rust", async () => (await import("@codemirror/lang-rust")).rust());
register(["py", "pyw"], "Python", async () => (await import("@codemirror/lang-python")).python());
register(["html", "htm", "vue", "svelte"], "HTML", async () => [
  (await import("@codemirror/lang-html")).html(),
  await emmet("html"),
  (await import("./linkedTags")).linkedTagRename,
]);
register(["css"], "CSS", async () => [(await import("@codemirror/lang-css")).css(), await emmet("css")]);
register(["scss"], "CSS", async () => [(await import("@codemirror/lang-css")).css(), await emmet("scss")]);
register(["less"], "CSS", async () => [(await import("@codemirror/lang-css")).css(), await emmet("less")]);
register(["json", "jsonc"], "JSON", async () => (await import("@codemirror/lang-json")).json());
register(["md", "markdown"], "Markdown", async () => (await import("@codemirror/lang-markdown")).markdown());
/** Ancien mode CodeMirror 5 (coloration seule, sans arbre syntaxique complet). */
async function legacy(load: () => Promise<Parameters<typeof import("@codemirror/language").StreamLanguage.define>[0]>): Promise<Extension> {
  const { StreamLanguage } = await import("@codemirror/language");
  return StreamLanguage.define(await load());
}

// Écosystème Java : sources, descripteurs Maven et Jakarta EE, configuration Spring, builds Gradle.
register(["java"], "Java", async () => (await import("@codemirror/lang-java")).java());
register(["xml", "xsd", "xsl", "xslt", "wsdl", "tld", "xhtml", "fxml", "svg"], "XML", async () => (await import("@codemirror/lang-xml")).xml());
register(["yml", "yaml"], "YAML", async () => (await import("@codemirror/lang-yaml")).yaml());
register(["properties"], "Properties", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/properties")).properties));
register(["gradle", "groovy"], "Groovy", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/groovy")).groovy));
register(["kt", "kts"], "Kotlin", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).kotlin));
register(["scala"], "Scala", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).scala));
register(["jsp", "jspf", "tag"], "JSP", async () => [(await import("@codemirror/lang-html")).html(), await emmet("html")]);

register(["php"], "PHP", async () => [(await import("@codemirror/lang-php")).php(), (await import("./linkedTags")).linkedTagRename]);

// Autres langages : coloration (modes CodeMirror 5) ; un serveur de langage ou une extension VS Code
// apporte le reste. (Elixir et Makefile : coloration approchée, Ruby et Shell.)
fallback(["cs", "csx"], "C#", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).csharp));
fallback(["mm"], "Objective-C++", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).objectiveCpp));
fallback(["dart"], "Dart", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).dart));
fallback(["glsl", "vert", "frag", "geom", "comp", "hlsl", "shader"], "Shader", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).shader));
fallback(["sh", "bash", "zsh", "ksh", "fish", "bats", "command", "@shell"], "Shell", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell));
fallback(["ps1", "psm1", "psd1"], "PowerShell", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/powershell")).powerShell));
fallback(["dockerfile", "containerfile", "@dockerfile"], "Dockerfile", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile));
fallback(["toml", "@toml"], "TOML", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/toml")).toml));
fallback(["ini", "cfg", "conf", "editorconfig", "env", "@ini"], "INI", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/properties")).properties));
fallback(["lua"], "Lua", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/lua")).lua));
fallback(["rb", "rake", "gemspec", "ru", "podspec", "@ruby"], "Ruby", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby));
fallback(["ex", "exs"], "Elixir", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby));
fallback(["pl", "pm", "t"], "Perl", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/perl")).perl));
fallback(["r", "rmd"], "R", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/r")).r));
fallback(["swift"], "Swift", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/swift")).swift));
fallback(["hs", "lhs"], "Haskell", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/haskell")).haskell));
fallback(["erl", "hrl"], "Erlang", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/erlang")).erlang));
fallback(["clj", "cljs", "cljc", "edn"], "Clojure", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clojure")).clojure));
fallback(["scm", "ss", "rkt"], "Scheme", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/scheme")).scheme));
fallback(["lisp", "lsp", "el", "cl"], "Lisp", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/commonlisp")).commonLisp));
fallback(["jl"], "Julia", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/julia")).julia));
fallback(["ml", "mli"], "OCaml", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/mllike")).oCaml));
fallback(["fs", "fsi", "fsx"], "F#", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/mllike")).fSharp));
fallback(["f", "f90", "f95", "f03", "for"], "Fortran", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/fortran")).fortran));
fallback(["pas", "dpr", "lpr"], "Pascal", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/pascal")).pascal));
fallback(["vb", "bas"], "Visual Basic", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/vb")).vb));
fallback(["vbs"], "VBScript", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/vbscript")).vbScript));
fallback(["tcl"], "Tcl", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/tcl")).tcl));
fallback(["coffee"], "CoffeeScript", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/coffeescript")).coffeeScript));
fallback(["sass"], "Sass", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/sass")).sass));
fallback(["styl"], "Stylus", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/stylus")).stylus));
fallback(["pug", "jade"], "Pug", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/pug")).pug));
fallback(["@nginx"], "Nginx", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/nginx")).nginx));
fallback(["proto"], "Protocol Buffers", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/protobuf")).protobuf));
fallback(["cmake", "@cmake"], "CMake", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/cmake")).cmake));
fallback(["diff", "patch"], "Diff", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/diff")).diff));
fallback(["v", "sv", "svh"], "Verilog", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/verilog")).verilog));
fallback(["vhd", "vhdl"], "VHDL", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/vhdl")).vhdl));
fallback(["cr"], "Crystal", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/crystal")).crystal));
fallback(["d"], "D", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/d")).d));
fallback(["elm"], "Elm", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/elm")).elm));
fallback(["hx"], "Haxe", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/haxe")).haxe));
fallback(["cypher", "cyp"], "Cypher", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/cypher")).cypher));
fallback(["rq", "sparql"], "SPARQL", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/sparql")).sparql));
fallback(["ttl"], "Turtle", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/turtle")).turtle));
fallback(["feature"], "Gherkin", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/gherkin")).gherkin));
fallback(["j2", "jinja", "jinja2", "twig", "njk"], "Jinja", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/jinja2")).jinja2));
fallback(["http", "rest"], "HTTP", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/http")).http));
fallback(["pp"], "Puppet", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/puppet")).puppet));
fallback(["m"], "MATLAB / Octave", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/octave")).octave));
fallback(["st"], "Smalltalk", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/smalltalk")).smalltalk));
fallback(["cob", "cbl", "cpy"], "COBOL", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/cobol")).cobol));
fallback(["s", "asm"], "Assembleur", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/gas")).gas));
fallback(["tex", "sty", "cls", "ltx"], "LaTeX", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/stex")).stex));
fallback(["wat", "wast"], "WebAssembly (texte)", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/wast")).wast));
fallback(["xq", "xquery", "xqy"], "XQuery", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/xquery")).xQuery));
fallback(["nsi", "nsh"], "NSIS", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/nsis")).nsis));
fallback(["sas"], "SAS", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/sas")).sas));
fallback(["vm"], "Velocity", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/velocity")).velocity));
fallback(["spec"], "RPM spec", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/rpm")).rpmSpec));
fallback(["sieve"], "Sieve", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/sieve")).sieve));
fallback(["@makefile", "mk", "mak"], "Makefile", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell));
fallback(["@ignore"], "Ignore", () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell));

// SQL (dialecte d'après l'extension), Go, C et C++ : analyse syntaxique complète.
const sqlDialect = (dialect?: "PostgreSQL" | "MySQL" | "MariaSQL" | "MSSQL" | "SQLite" | "PLSQL" | "Cassandra") => async () => {
  const m = await import("@codemirror/lang-sql");
  return m.sql({ dialect: dialect ? m[dialect] : m.StandardSQL });
};
register(["sql", "ddl", "dml"], "SQL", sqlDialect());
register(["pgsql", "psql"], "SQL (PostgreSQL)", sqlDialect("PostgreSQL"));
register(["mysql"], "SQL (MySQL)", sqlDialect("MySQL"));
register(["tsql"], "SQL (SQL Server)", sqlDialect("MSSQL"));
register(["plsql", "pls", "pkb", "pks"], "SQL (PL/SQL)", sqlDialect("PLSQL"));
register(["cql"], "CQL (Cassandra)", sqlDialect("Cassandra"));
register(["go"], "Go", async () => (await import("@codemirror/lang-go")).go());
register(["c", "h"], "C", async () => (await import("@codemirror/lang-cpp")).cpp());
register(["cpp", "cc", "cxx", "c++", "hpp", "hh", "hxx", "h++", "ino", "cu", "cuh"], "C++", async () => (await import("@codemirror/lang-cpp")).cpp());
register(["astro"], "Astro", async () => [(await import("@codemirror/lang-html")).html(), await emmet("html")]);
register(["mdx"], "MDX", async () => (await import("@codemirror/lang-markdown")).markdown());
register(["ipynb", "webmanifest", "babelrc", "eslintrc", "prettierrc", "jsonl", "geojson", "har"], "JSON", async () => (await import("@codemirror/lang-json")).json());
register(["csproj", "vbproj", "fsproj", "props", "targets", "resx", "xaml", "plist", "kml", "gpx", "rss", "atom", "storyboard", "xib"], "XML", async () => (await import("@codemirror/lang-xml")).xml());
register(["yaml-tmlanguage", "sublime-syntax"], "YAML", async () => (await import("@codemirror/lang-yaml")).yaml());

/** Fichiers reconnus à leur nom (sans extension, ou nom complet) : nom en minuscules → clé de langage. */
const BY_NAME: Record<string, string> = {
  dockerfile: "@dockerfile", containerfile: "@dockerfile", makefile: "@makefile", gnumakefile: "@makefile",
  "cmakelists.txt": "@cmake", gemfile: "@ruby", rakefile: "@ruby", vagrantfile: "@ruby", podfile: "@ruby", brewfile: "@ruby",
  jenkinsfile: "groovy", procfile: "@ini", "nginx.conf": "@nginx", "cargo.lock": "@toml", "poetry.lock": "@toml", pipfile: "@toml",
  ".bashrc": "@shell", ".zshrc": "@shell", ".profile": "@shell", ".bash_profile": "@shell", ".env": "@ini", ".gitconfig": "@ini",
  ".gitignore": "@ignore", ".dockerignore": "@ignore", ".npmignore": "@ignore", ".prettierignore": "@ignore", ".eslintignore": "@ignore",
  ".gitattributes": "@ignore", ".npmrc": "@ini", ".yarnrc": "@ini", ".htaccess": "@nginx",
};

/** Clé de langage d'après le nom du fichier (`Dockerfile.dev`, `.env.local`), sinon `null`. */
export function languageByName(path: string): string | null {
  const base = (path.split(/[\\/]/).pop() ?? "").toLowerCase();
  if (BY_NAME[base]) return BY_NAME[base];
  if (/^(docker|container)file[.-]/.test(base)) return "@dockerfile";
  if (/^\.env(\.|$)/.test(base)) return "@ini";
  if (/^requirements.*\.txt$/.test(base)) return "@ignore";
  return null;
}

/** Langages des extensions : remplacés en bloc à chaque rechargement, sans masquer un langage intégré. */
let fromExtensions: Record<string, { name: string; load: Loader }> = {};

/** Doubles extensions des extensions (`blade.php`), de la plus longue à la plus courte. */
let dotted: string[] = [];

/**
 * `languages` : extension de fichier → nom affiché, et coloration : celle d'un langage intégré désigné par
 * une de ses extensions (`grammar`), sinon la grammaire TextMate de l'extension (`textmate`, sa portée).
 */
export function setExtensionLanguages(languages: Array<{ extensions: string[]; name: string; grammar?: string; textmate?: string; data?: LanguageData }>) {
  const next: typeof fromExtensions = {};
  for (const l of languages) {
    const borrowed = l.grammar ? loaders[l.grammar]?.load : undefined;
    const scope = l.textmate;
    const load: Loader = borrowed ?? (scope ? () => textmateLanguage(scope, l.name, l.data) : async () => []);
    for (const ext of l.extensions) if (!loaders[ext]) next[ext] = { name: l.name, load };
  }
  fromExtensions = next;
  dotted = Object.keys(next)
    .filter((e) => e.includes("."))
    .sort((a, b) => b.length - a.length);
}

/** Extension de fichier qui désigne le langage : une double extension connue (`blade.php`), sinon la dernière. */
export function languageExtension(path: string, known: readonly string[] = dotted): string {
  const base = (path.split(/[\\/]/).pop() ?? "").toLowerCase();
  return known.find((e) => base.endsWith("." + e) && base.length > e.length + 1) ?? extensionOf(path);
}

const entryFor = (path: string) => {
  const ext = languageExtension(path);
  const byName = languageByName(path);
  return (
    loaders[ext] ??
    fromExtensions[ext] ??
    (byName ? (loaders[byName] ?? fromExtensions[byName] ?? fallbacks[byName]) : undefined) ??
    fallbacks[ext]
  );
};

export function extensionOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function languageName(path: string): string {
  return entryFor(path)?.name ?? "Texte brut";
}

export async function loadLanguage(path: string): Promise<Extension | null> {
  const entry = entryFor(path);
  return entry ? entry.load() : null;
}
