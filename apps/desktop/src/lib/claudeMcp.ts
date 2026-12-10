// Serveurs du `.mcp.json` d'un projet : Claude Code ne les charge qu'une fois approuvés
// (`enabledMcpjsonServers` dans `.claude/settings.local.json`), et ne les montre pas dans
// l'état de la session tant qu'ils ne le sont pas.

export interface ProjectServer {
  name: string;
  /** Commande ou adresse, pour l'affichage. */
  target: string;
  state: "pending" | "rejected";
}

function parse(text: string | null | undefined): any {
  if (!text?.trim()) return {};
  const v = JSON.parse(text);
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Serveurs déclarés dans `.mcp.json` qui ne sont pas encore chargés par la session. */
export function projectServers(mcpJson: string | null, settingsJson: string | null, loaded: string[]): ProjectServer[] {
  let servers: Record<string, any>;
  let settings: any;
  try {
    servers = parse(mcpJson).mcpServers ?? {};
    settings = parse(settingsJson);
  } catch {
    return [];
  }
  if (settings.enableAllProjectMcpServers === true) return [];
  const enabled = new Set(names(settings.enabledMcpjsonServers));
  const rejected = new Set(names(settings.disabledMcpjsonServers));
  return Object.entries(servers)
    .filter(([name]) => !loaded.includes(name) && !enabled.has(name))
    .map(([name, cfg]) => ({
      name,
      target: cfg?.url ?? [cfg?.command, ...(Array.isArray(cfg?.args) ? cfg.args : [])].filter(Boolean).join(" "),
      state: rejected.has(name) ? "rejected" : "pending",
    }));
}

/** Nouveau `.claude/settings.local.json` où ces serveurs sont approuvés ou refusés (le reste est conservé). */
export function decideServers(settingsJson: string | null, servers: string[], approve: boolean): string {
  const settings = parse(settingsJson);
  const [into, from] = approve ? ["enabledMcpjsonServers", "disabledMcpjsonServers"] : ["disabledMcpjsonServers", "enabledMcpjsonServers"];
  const kept = names(settings[into]);
  settings[into] = [...kept, ...servers.filter((n) => !kept.includes(n))];
  const rest = names(settings[from]).filter((n) => !servers.includes(n));
  if (rest.length) settings[from] = rest;
  else delete settings[from];
  return JSON.stringify(settings, null, 2) + "\n";
}

export const approveServer = (settingsJson: string | null, name: string) => decideServers(settingsJson, [name], true);
