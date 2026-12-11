// « Copier pour partager » : la sélection en Markdown, prête à coller dans un ticket, un chat ou une revue.

const FENCE_LANG: Record<string, string> = {
  ts: "ts", tsx: "tsx", js: "js", jsx: "jsx", mjs: "js", cjs: "js", json: "json", jsonc: "jsonc",
  py: "python", rs: "rust", php: "php", go: "go", java: "java", kt: "kotlin", cs: "csharp", c: "c", h: "c",
  cpp: "cpp", hpp: "cpp", rb: "ruby", sh: "bash", bash: "bash", ps1: "powershell", sql: "sql",
  html: "html", xml: "xml", css: "css", scss: "scss", vue: "vue", svelte: "svelte",
  md: "markdown", yml: "yaml", yaml: "yaml", toml: "toml", ini: "ini", dockerfile: "dockerfile",
};

/** Langage du bloc de code d'après le nom du fichier (vide s'il est inconnu). */
export function fenceLanguage(name: string): string {
  const lower = name.toLowerCase();
  if (lower === "dockerfile") return "dockerfile";
  const ext = lower.includes(".") ? lower.split(".").pop()! : "";
  return FENCE_LANG[ext] ?? "";
}

/** Bloc Markdown : chemin et lignes, puis le code dans une clôture plus longue que celles qu'il contient. */
export function shareMarkdown(rel: string, fromLine: number, toLine: number, text: string): string {
  const lines = fromLine === toLine ? `${fromLine}` : `${fromLine}-${toLine}`;
  const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const body = text.replace(/\s+$/, "");
  return `\`${rel}:${lines}\`\n\n${fence}${fenceLanguage(rel.split("/").pop() ?? rel)}\n${body}\n${fence}\n`;
}
