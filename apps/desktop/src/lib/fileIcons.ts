// Icône et couleur d'un fichier selon son nom (inspiré des thèmes d'icônes de VS Code).

export type FileIconKind =
  | "code"
  | "json"
  | "markup"
  | "style"
  | "text"
  | "image"
  | "config"
  | "package"
  | "lock"
  | "database"
  | "shell"
  | "git"
  | "file";

export interface FileIconSpec {
  kind: FileIconKind;
  color: string;
}

const BY_NAME: Record<string, FileIconSpec> = {
  "package.json": { kind: "package", color: "#e5484d" },
  "cargo.toml": { kind: "package", color: "#dea584" },
  "composer.json": { kind: "package", color: "#8892bf" },
  "pyproject.toml": { kind: "package", color: "#4b8bbe" },
  "requirements.txt": { kind: "package", color: "#4b8bbe" },
  "go.mod": { kind: "package", color: "#00add8" },
  "pom.xml": { kind: "package", color: "#c71a36" },
  "build.gradle": { kind: "package", color: "#3fa7b5" },
  "build.gradle.kts": { kind: "package", color: "#3fa7b5" },
  "settings.gradle": { kind: "package", color: "#3fa7b5" },
  "settings.gradle.kts": { kind: "package", color: "#3fa7b5" },
  "application.properties": { kind: "config", color: "#6db33f" },
  "application.yml": { kind: "config", color: "#6db33f" },
  "application.yaml": { kind: "config", color: "#6db33f" },
  "web.xml": { kind: "config", color: "#e76f00" },
  mvnw: { kind: "shell", color: "#c71a36" },
  "mvnw.cmd": { kind: "shell", color: "#c71a36" },
  gradlew: { kind: "shell", color: "#3fa7b5" },
  "gradlew.bat": { kind: "shell", color: "#3fa7b5" },
  ".gitignore": { kind: "git", color: "#f05133" },
  ".gitattributes": { kind: "git", color: "#f05133" },
  ".gitmodules": { kind: "git", color: "#f05133" },
  dockerfile: { kind: "config", color: "#2496ed" },
  ".env": { kind: "config", color: "#e5c07b" },
  ".editorconfig": { kind: "config", color: "#9aa0a6" },
  license: { kind: "text", color: "#e5c07b" },
};

const BY_EXT: Record<string, FileIconSpec> = {};
const add = (spec: FileIconSpec, ...exts: string[]) => exts.forEach((e) => (BY_EXT[e] = spec));

add({ kind: "code", color: "#3178c6" }, "ts", "mts", "cts", "tsx");
add({ kind: "code", color: "#e8d44d" }, "js", "mjs", "cjs", "jsx");
add({ kind: "code", color: "#4b8bbe" }, "py", "pyi", "ipynb");
add({ kind: "code", color: "#dea584" }, "rs");
add({ kind: "code", color: "#00add8" }, "go");
add({ kind: "code", color: "#8892bf" }, "php");
add({ kind: "code", color: "#e76f00" }, "java", "kt", "kts", "scala", "groovy", "gradle");
add({ kind: "code", color: "#e76f00" }, "jsp", "jspf");
add({ kind: "package", color: "#e76f00" }, "jar", "war", "ear");
add({ kind: "code", color: "#659ad2" }, "c", "h", "cpp", "cc", "hpp", "cs");
add({ kind: "code", color: "#cc342d" }, "rb");
add({ kind: "code", color: "#f05138" }, "swift");
add({ kind: "code", color: "#41b883" }, "vue");
add({ kind: "code", color: "#ff3e00" }, "svelte");
add({ kind: "code", color: "#6a9fb5" }, "lua", "dart", "ex", "exs", "hs", "zig");
add({ kind: "json", color: "#cbcb41" }, "json", "jsonc", "json5");
add({ kind: "markup", color: "#e34c26" }, "html", "htm", "xml", "svg", "xsd", "xsl", "xslt", "wsdl", "tld", "xhtml", "fxml");
add({ kind: "style", color: "#a970ff" }, "css", "scss", "sass", "less");
add({ kind: "text", color: "#519aba" }, "md", "mdx", "markdown");
add({ kind: "text", color: "#9aa0a6" }, "txt", "log", "csv", "rst");
add({ kind: "image", color: "#a074c4" }, "png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "avif");
add({ kind: "config", color: "#e5484d" }, "yml", "yaml");
add({ kind: "config", color: "#9aa0a6" }, "toml", "ini", "cfg", "conf", "properties", "env");
add({ kind: "lock", color: "#7f848e" }, "lock");
add({ kind: "database", color: "#e38c00" }, "sql", "db", "sqlite", "prisma");
add({ kind: "shell", color: "#89e051" }, "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd");

export function fileIcon(name: string): FileIconSpec {
  const lower = name.toLowerCase();
  const named = BY_NAME[lower];
  if (named) return named;
  if (lower.startsWith(".env.")) return BY_NAME[".env"];
  if (lower.endsWith(".lock") || lower === "pnpm-lock.yaml" || lower === "package-lock.json") {
    return BY_EXT.lock;
  }
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 ? lower.slice(dot + 1) : "";
  return BY_EXT[ext] ?? { kind: "file", color: "#9aa0a6" };
}

const BADGE_BY_NAME: Record<string, string> = {
  "package.json": "npm",
  "cargo.toml": "rs",
  "pom.xml": "mvn",
  dockerfile: "dk",
  license: "©",
  ".gitignore": "git",
  ".gitattributes": "git",
  ".gitmodules": "git",
};
const BADGE_BY_EXT: Record<string, string> = { json: "{}", jsonc: "{}", json5: "{}", md: "M↓", markdown: "M↓", lock: "🔒" };

/** Texte de la pastille du thème d'icônes « pastilles » : l'extension, abrégée. */
export function fileBadge(name: string): string {
  const lower = name.toLowerCase();
  if (BADGE_BY_NAME[lower]) return BADGE_BY_NAME[lower];
  if (lower.startsWith(".env")) return "env";
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 ? lower.slice(dot + 1) : "";
  if (BADGE_BY_EXT[ext]) return BADGE_BY_EXT[ext];
  if (ext) return ext.slice(0, 3);
  return lower.replace(/^\./, "").slice(0, 1) || "•";
}
