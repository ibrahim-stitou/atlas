// Connexion de Claude Code vue depuis Lumen : état (`claude auth status`), méthode choisie
// dans les paramètres (appliquée aux prochains processus), connexion dans un terminal de Lumen.
import { createRoot, createSignal, on, createEffect } from "solid-js";
import { homeDir } from "@tauri-apps/api/path";
import { assist, claudeAuth, type AuthConfig, type AuthProvider, type AuthStatus, type SecretKind, type TestReport } from "./ipc";
import { t } from "./i18n";
import { notifyError, notifyInfo } from "./notify";
import { settings } from "./settings";
import { openTerminal } from "./terminals";

export const [authStatus, setAuthStatus] = createSignal<AuthStatus | null>(null);
export const [authChecking, setAuthChecking] = createSignal(false);
export const [testReport, setTestReport] = createSignal<TestReport | null>(null);
export const [testing, setTesting] = createSignal(false);

/** Secret propre à chaque méthode (facultatif pour Bedrock et Foundry). */
export const SECRET_OF: Partial<Record<AuthProvider, SecretKind>> = {
  apiKey: "apiKey",
  token: "oauthToken",
  bedrock: "bedrockToken",
  foundry: "foundryKey",
};

export const PROVIDER_LABELS: Record<AuthProvider, string> = {
  subscription: "Compte Claude / Console",
  apiKey: "Clé API de la Console",
  token: "Jeton longue durée",
  bedrock: "Amazon Bedrock",
  vertex: "Google Vertex AI",
  foundry: "Microsoft Foundry",
};

const authConfig = (): AuthConfig => ({
  provider: settings["claude.provider"],
  region: settings["claude.cloudRegion"],
  project: settings["claude.vertexProject"],
  resource: settings["claude.foundryResource"],
});

let refreshing: Promise<AuthStatus | null> | null = null;

export function refreshAuth(): Promise<AuthStatus | null> {
  refreshing ??= (async () => {
    setAuthChecking(true);
    try {
      const status = await claudeAuth.status();
      setAuthStatus(status);
      return status;
    } catch (e) {
      notifyError(`État de Claude Code illisible : ${e}`);
      return null;
    } finally {
      setAuthChecking(false);
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Applique la méthode (et son secret) aux prochains processus Claude, puis relit l'état. */
export async function applyAuth() {
  await claudeAuth.configure(authConfig()).catch((e) => notifyError(String(e)));
  // Les suggestions en ligne repartent avec la nouvelle méthode.
  await assist.reset().catch(() => {});
  setTestReport(null);
  await refreshAuth();
}

/** Lancé une fois au démarrage : suit les réglages de connexion. */
export function startAccountTracking() {
  createRoot(() => {
    createEffect(on(() => JSON.stringify(authConfig()), () => void applyAuth()));
  });
}

export async function saveSecret(secret: SecretKind, value: string) {
  await claudeAuth.setSecret(secret, value);
  await applyAuth();
}

export async function clearSecret(secret: SecretKind) {
  await claudeAuth.clearSecret(secret);
  await applyAuth();
}

export async function testConnection(): Promise<TestReport> {
  setTesting(true);
  try {
    const report = await claudeAuth.test();
    setTestReport(report);
    return report;
  } finally {
    setTesting(false);
  }
}

/**
 * Lance `claude auth login` (ou `setup-token`) dans un terminal de Lumen : Claude Code ouvre
 * le navigateur ; l'état est relu quand le terminal se termine.
 */
export async function loginInTerminal(kind: "claudeai" | "console" | "setupToken") {
  const program = await claudeAuth.binary();
  if (!program) return notifyError("Claude Code est introuvable : installez-le d'abord.");
  const args = kind === "setupToken" ? ["setup-token"] : ["auth", "login", `--${kind}`];
  openTerminal({
    title: kind === "setupToken" ? "Claude : jeton" : "Claude : connexion",
    shell: { program, args },
    cwd: await homeDir(),
    onExit: () => void refreshAuth().then((s) => {
      if (kind !== "setupToken" && s?.loggedIn) notifyInfo(t("Claude Code connecté"));
    }),
  });
}

export async function logout() {
  try {
    await claudeAuth.logout();
  } catch (e) {
    notifyError(`Déconnexion impossible : ${e}`);
  }
  await refreshAuth();
}

/** Méthode lisible d'après l'état de Claude Code. */
export function methodText(s: AuthStatus): string {
  if (s.apiProvider && s.apiProvider !== "firstParty") {
    const names: Record<string, string> = { bedrock: "Amazon Bedrock", vertex: "Google Vertex AI", foundry: "Microsoft Foundry" };
    return names[s.apiProvider] ?? s.apiProvider;
  }
  switch (s.authMethod) {
    case "claude.ai":
      return s.subscriptionType ? `${t("Compte Claude")} ${s.subscriptionType[0].toUpperCase()}${s.subscriptionType.slice(1)}` : t("Compte Claude");
    case "console":
      return t("Console Anthropic");
    case "api_key":
      return s.apiKeySource ? `${t("Clé API")} (${s.apiKeySource})` : t("Clé API");
    case "oauth_token":
      return t("Jeton longue durée");
    default:
      return s.authMethod ?? "inconnue";
  }
}

/** Vrai si l'abonnement a un quota (fenêtres de 5 h et de la semaine). */
export const hasSubscription = (s: AuthStatus | null) => !!s && s.authMethod === "claude.ai";
