// Fiche « Serveurs MCP » : état de chaque serveur dans la session (connecté, en attente,
// échec, authentification requise, désactivé), activation pour ce projet, reconnexion,
// ajout (portée locale, projet ou utilisateur) et retrait.
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { ask } from "@tauri-apps/plugin-dialog";
import { mcpReconnect, mcpSheetOpen, mcpStatus, mcpToggle, requestSessionAction, setMcpSheetOpen, type McpServer } from "../lib/claude";
import { approveServer, decideServers, projectServers, type ProjectServer } from "../lib/claudeMcp";
import { claudeMcp, fs, type McpServerSpec } from "../lib/ipc";
import { t } from "../lib/i18n";
import { notifyError, notifyInfo } from "../lib/notify";
import { workspace } from "../lib/workspace";
import { X } from "./Icons";

const STATUS: Record<string, [string, string]> = {
  connected: ["ok", "Connecté"],
  pending: ["wait", "Connexion…"],
  failed: ["bad", "Échec"],
  "needs-auth": ["warn", "Authentification requise"],
  disabled: ["off", "Désactivé"],
};

const SCOPES: Record<string, string> = {
  local: "Local (vous, ce projet)",
  project: "Projet (.mcp.json, partagé)",
  user: "Utilisateur (tous vos projets)",
  claudeai: "Connecteur claude.ai",
  dynamic: "Atlas",
  sdk: "Atlas",
  plugin: "Plugin",
  enterprise: "Organisation",
  managed: "Organisation",
};

/** Découpe une ligne d'arguments en respectant les guillemets. */
export function splitArgs(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

const mcpJsonPath = (dir: string) => `${dir}/.mcp.json`;
const localSettingsPath = (dir: string) => `${dir}/.claude/settings.local.json`;
const readOrNull = (path: string) => fs.readFile(path).catch(() => null);

async function writeLocalSettings(dir: string, text: string) {
  await fs.listDir(`${dir}/.claude`).catch(() => fs.createDir(dir, ".claude"));
  await fs.writeFile(localSettingsPath(dir), text);
}

/**
 * Avant de lancer Claude Code : en mode non interactif, il démarre les serveurs du
 * `.mcp.json` du projet sans demander. Atlas pose donc la question, comme le fait Claude
 * Code dans un terminal, et retient la réponse dans `.claude/settings.local.json`.
 */
export async function reviewProjectServers(dir: string): Promise<void> {
  const mcpJson = await readOrNull(mcpJsonPath(dir));
  if (!mcpJson) return;
  const settings = await readOrNull(localSettingsPath(dir));
  const undecided = projectServers(mcpJson, settings, []).filter((s) => s.state === "pending");
  if (!undecided.length) return;
  const list = undecided.map((s) => `• ${s.name} : ${s.target.slice(0, 80)}`).join("\n");
  const approve = await ask(
    t("Ce projet déclare des serveurs MCP dans .mcp.json :\n\n{list}\n\nUn serveur MCP lance du code sur votre machine. Les autoriser ?", { list }),
    { title: t("Serveurs MCP du projet"), kind: "warning", okLabel: t("Autoriser"), cancelLabel: t("Refuser") },
  );
  try {
    await writeLocalSettings(dir, decideServers(settings, undecided.map((s) => s.name), approve));
  } catch (e) {
    notifyError(String(e));
  }
}

export function McpSheet() {
  const [servers, setServers] = createSignal<McpServer[] | null>(null);
  const [waiting, setWaiting] = createSignal<ProjectServer[]>([]);
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal("");
  const [adding, setAdding] = createSignal(false);
  const [form, setForm] = createSignal<{ name: string; scope: McpServerSpec["scope"]; transport: McpServerSpec["transport"]; target: string; args: string }>({
    name: "",
    scope: "local",
    transport: "stdio",
    target: "",
    args: "",
  });

  // Les connecteurs arrivent quelques secondes après le démarrage : on réinterroge tant
  // qu'un serveur se connecte encore (au plus une minute).
  let polls = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  const refresh = async (auto = false) => {
    if (!auto) polls = 0;
    clearTimeout(timer);
    try {
      const list = await mcpStatus();
      setServers(list);
      setError("");
      const dir = workspace();
      setWaiting(dir ? projectServers(await readOrNull(mcpJsonPath(dir)), await readOrNull(localSettingsPath(dir)), list.map((m) => m.name)) : []);
      if (mcpSheetOpen() && polls++ < 30 && (list.length <= 1 || list.some((m) => m.status === "pending")))
        timer = setTimeout(() => void refresh(true), 2000);
    } catch (e) {
      setServers(null);
      setError(String(e instanceof Error ? e.message : e));
    }
  };

  createEffect(on(mcpSheetOpen, (open) => (open ? void refresh() : clearTimeout(timer))));

  onMount(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && mcpSheetOpen() && setMcpSheetOpen(false);
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  const act = async (name: string, run: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await run();
    } catch (e) {
      notifyError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy("");
      await refresh();
    }
  };

  const [needsRestart, setNeedsRestart] = createSignal(false);
  const [starting, setStarting] = createSignal(false);

  /** Lance (ou relance) Claude Code, puis relit l'état dès que la session répond. */
  const startClaude = async (kind: "start" | "restart" = "start") => {
    requestSessionAction({ kind });
    setNeedsRestart(false);
    setServers(null);
    setError(t("Démarrage de Claude Code…"));
    setStarting(true);
    if (kind === "restart") await new Promise((r) => setTimeout(r, 1500));
    try {
      await waitForSession();
    } finally {
      setStarting(false);
    }
  };

  const waitForSession = async () => {
    for (let i = 0; i < 30 && mcpSheetOpen(); i++) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        await mcpStatus();
        await refresh();
        return;
      } catch {
        /* pas encore prêt */
      }
    }
  };

  const add = async () => {
    const dir = workspace();
    const f = form();
    if (!dir || !f.name.trim() || !f.target.trim()) return;
    setBusy("+");
    try {
      await claudeMcp.add(dir, { name: f.name.trim(), scope: f.scope, transport: f.transport, target: f.target.trim(), args: splitArgs(f.args) });
      notifyInfo(t("Serveur MCP « {name} » ajouté.", { name: f.name.trim() }));
      setNeedsRestart(true);
      setForm({ ...f, name: "", target: "", args: "" });
      setAdding(false);
    } catch (e) {
      notifyError(String(e));
    } finally {
      setBusy("");
    }
  };

  const remove = async (server: McpServer) => {
    const dir = workspace();
    if (!dir || !server.scope) return;
    const ok = await ask(t("Retirer le serveur MCP « {name} » ({scope}) ?", { name: server.name, scope: t(SCOPES[server.scope] ?? server.scope) }), {
      title: "Atlas",
      kind: "warning",
      okLabel: t("Retirer"),
      cancelLabel: t("Annuler"),
    });
    if (!ok) return;
    await act(server.name, () => claudeMcp.remove(dir, server.name, server.scope!).then(() => setNeedsRestart(true)));
  };

  const approve = async (name: string) => {
    const dir = workspace();
    if (!dir) return;
    await act(name, async () => {
      await writeLocalSettings(dir, approveServer(await readOrNull(localSettingsPath(dir)), name));
      notifyInfo(t("Serveur « {name} » approuvé.", { name }));
      setNeedsRestart(true);
    });
  };

  const removable = (s: McpServer) => ["local", "project", "user"].includes(s.scope ?? "");

  return (
    <Show when={mcpSheetOpen()}>
      <div class="palette-backdrop" onClick={() => setMcpSheetOpen(false)}>
        <div class="session-sheet mcp-sheet" role="dialog" aria-label={t("Serveurs MCP")} onClick={(e) => e.stopPropagation()}>
          <header>
            <strong>{t("Serveurs MCP")}</strong>
            <span class="spacer" />
            <Show when={needsRestart() && servers()}>
              <button class="primary" title={t("Relance Claude Code sur la même conversation pour charger la configuration")} onClick={() => void startClaude("restart")}>
                {t("Redémarrer pour appliquer")}
              </button>
            </Show>
            <button onClick={() => void refresh()} title={t("Actualiser l'état")}>
              {t("Actualiser")}
            </button>
            <button classList={{ on: adding() }} onClick={() => setAdding((v) => !v)}>
              {t("Ajouter")}
            </button>
            <button class="icon" title={t("Fermer (Échap)")} onClick={() => setMcpSheetOpen(false)}>
              <X size={14} />
            </button>
          </header>

          <Show when={adding()}>
            <section class="mcp-add">
              <div class="sheet-row">
                <span>{t("Nom")}</span>
                <input class="sheet-val" value={form().name} placeholder="docs" onInput={(e) => setForm({ ...form(), name: e.currentTarget.value })} />
              </div>
              <div class="sheet-row">
                <span>{t("Portée")}</span>
                <select class="sheet-val" value={form().scope} onChange={(e) => setForm({ ...form(), scope: e.currentTarget.value as McpServerSpec["scope"] })}>
                  <For each={["local", "project", "user"]}>{(s) => <option value={s}>{t(SCOPES[s])}</option>}</For>
                </select>
              </div>
              <div class="sheet-row">
                <span>{t("Type")}</span>
                <select class="sheet-val" value={form().transport} onChange={(e) => setForm({ ...form(), transport: e.currentTarget.value as McpServerSpec["transport"] })}>
                  <option value="stdio">{t("Commande locale (stdio)")}</option>
                  <option value="http">HTTP</option>
                  <option value="sse">SSE</option>
                </select>
              </div>
              <div class="sheet-row">
                <span>{form().transport === "stdio" ? t("Commande") : t("Adresse")}</span>
                <input
                  class="sheet-val"
                  value={form().target}
                  placeholder={form().transport === "stdio" ? "npx" : "https://example.com/mcp"}
                  onInput={(e) => setForm({ ...form(), target: e.currentTarget.value })}
                />
              </div>
              <Show when={form().transport === "stdio"}>
                <div class="sheet-row">
                  <span>{t("Arguments")}</span>
                  <input class="sheet-val" value={form().args} placeholder="-y @modelcontextprotocol/server-memory" onInput={(e) => setForm({ ...form(), args: e.currentTarget.value })} />
                </div>
              </Show>
              <div class="mcp-add-actions">
                <span class="muted">{t("Les serveurs « Projet » vont dans .mcp.json et chaque personne doit les approuver.")}</span>
                <button class="primary" disabled={busy() === "+" || !form().name.trim() || !form().target.trim()} onClick={() => void add()}>
                  {t("Ajouter le serveur")}
                </button>
              </div>
            </section>
          </Show>

          <Show
            when={servers()}
            fallback={
              <section>
                <p class="muted">{error() || t("Chargement…")}</p>
                <Show when={error() && !starting()}>
                  <p class="muted">{t("L'état des serveurs vient de la session Claude Code en cours.")}</p>
                  <button onClick={() => void startClaude("start")}>{t("Démarrer Claude Code")}</button>
                </Show>
              </section>
            }
          >
            {(list) => (
              <section>
                <Show when={list().length} fallback={<p class="muted">{t("Aucun serveur MCP configuré pour ce projet.")}</p>}>
                  <table class="usage-table mcp-table">
                    <tbody>
                      <For each={list()}>
                        {(server) => {
                          const st = () => STATUS[server.status] ?? ["off", server.status];
                          return (
                            <tr>
                              <td>
                                <span class={`dot ${st()[0]}`} /> <strong>{server.name}</strong>
                                <div class="muted">
                                  {t(SCOPES[server.scope ?? ""] ?? server.scope ?? "")}
                                  {server.transport ? ` · ${server.transport}` : ""}
                                </div>
                              </td>
                              <td>
                                {t(st()[1])}
                                <Show when={server.tools}>
                                  <div class="muted">{t("{n} outils", { n: server.tools })}</div>
                                </Show>
                                <Show when={server.error}>
                                  <div class="muted" title={server.error}>
                                    {server.error!.slice(0, 80)}
                                  </div>
                                </Show>
                              </td>
                              <td class="mcp-actions">
                                <Show when={server.scope !== "sdk" && server.scope !== "dynamic"}>
                                  <button disabled={busy() === server.name} onClick={() => void act(server.name, () => mcpToggle(server.name, server.status === "disabled"))}>
                                    {server.status === "disabled" ? t("Activer") : t("Désactiver")}
                                  </button>
                                  <Show when={server.status !== "disabled"}>
                                    <button disabled={busy() === server.name} onClick={() => void act(server.name, () => mcpReconnect(server.name))}>
                                      {t("Reconnecter")}
                                    </button>
                                  </Show>
                                  <Show when={removable(server)}>
                                    <button disabled={busy() === server.name} onClick={() => void remove(server)}>
                                      {t("Retirer")}
                                    </button>
                                  </Show>
                                </Show>
                              </td>
                            </tr>
                          );
                        }}
                      </For>
                    </tbody>
                  </table>
                  <Show when={waiting().length}>
                    <h4>{t("Serveurs du projet non chargés (.mcp.json)")}</h4>
                    <table class="usage-table mcp-table">
                      <tbody>
                        <For each={waiting()}>
                          {(server) => (
                            <tr>
                              <td>
                                <span class="dot wait" /> <strong>{server.name}</strong>
                                <div class="muted" title={server.target}>
                                  {server.target.slice(0, 70)}
                                </div>
                              </td>
                              <td>{server.state === "rejected" ? t("Refusé") : t("Pas encore chargé")}</td>
                              <td class="mcp-actions">
                                <button disabled={busy() === server.name} onClick={() => void approve(server.name)}>
                                  {t("Approuver")}
                                </button>
                                <button
                                  disabled={busy() === server.name}
                                  onClick={() => void remove({ name: server.name, scope: "project", status: "pending", tools: 0 })}
                                >
                                  {t("Retirer")}
                                </button>
                              </td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                    <p class="muted">{t("Un serveur MCP lance du code sur votre machine : n'approuvez que ceux du projet auxquels vous faites confiance.")}</p>
                  </Show>
                  <p class="muted">{t("Activer ou désactiver vaut pour ce projet et reste en place aux prochaines sessions.")}</p>
                </Show>
              </section>
            )}
          </Show>
        </div>
      </div>
    </Show>
  );
}
