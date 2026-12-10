// Écran de connexion du panneau Claude : état de Claude Code, choix de la méthode,
// secrets saisis masqués (rangés dans le coffre du système), test de la connexion.
import { createEffect, createResource, createSignal, For, on, Show } from "solid-js";
import {
  authChecking,
  authStatus,
  clearSecret,
  loginInTerminal,
  logout,
  methodText,
  PROVIDER_LABELS,
  refreshAuth,
  saveSecret,
  SECRET_OF,
  testConnection,
  testing,
  testReport,
} from "../lib/claudeAccount";
import { t } from "../lib/i18n";
import { claudeAuth, fs, type AuthProvider } from "../lib/ipc";
import { notifyError, notifyInfo } from "../lib/notify";
import { settings, updateSetting } from "../lib/settings";

const PROVIDERS = Object.keys(PROVIDER_LABELS) as AuthProvider[];

const SECRET_LABELS: Record<string, { label: string; placeholder: string; optional?: boolean }> = {
  apiKey: { label: "Clé API", placeholder: "sk-ant-api03-…" },
  token: { label: "Jeton", placeholder: "sk-ant-oat01-…" },
  bedrock: { label: "Clé d'API Bedrock (facultative)", placeholder: "AWS_BEARER_TOKEN_BEDROCK", optional: true },
  foundry: { label: "Clé d'API Foundry (facultative)", placeholder: "ANTHROPIC_FOUNDRY_API_KEY", optional: true },
};

const HELP: Record<AuthProvider, string> = {
  subscription: "Connexion faite par Claude Code dans le navigateur ; Lumen ne voit aucun identifiant.",
  apiKey: "Facturation à l'usage de la Console Anthropic. La clé est rangée dans le coffre du système, jamais dans settings.json.",
  token: "Pour une machine sans navigateur : générez un jeton avec « claude setup-token » (abonnement requis), puis collez-le ici.",
  bedrock: "Identifiants AWS habituels (profil, variables, SSO) ou clé d'API Bedrock. Région obligatoire.",
  vertex: "Identifiants Google Cloud par défaut (gcloud auth application-default login). Région et projet obligatoires.",
  foundry: "Identifiants Azure par défaut ou clé d'API. Ressource obligatoire.",
};

export function ClaudeConnect(props: { onClose?: () => void }) {
  const provider = () => settings["claude.provider"];
  const secret = () => SECRET_OF[provider()];
  const [value, setValue] = createSignal("");
  const [hasSecret, { refetch }] = createResource(secret, (s) => claudeAuth.hasSecret(s).catch(() => false));
  createEffect(on(provider, () => setValue("")));

  const save = async () => {
    const s = secret();
    if (!s || !value().trim()) return;
    try {
      await saveSecret(s, value());
      setValue("");
      void refetch();
      notifyInfo(t("Rangé dans le coffre du système."));
    } catch (e) {
      notifyError(String(e));
    }
  };

  const remove = async () => {
    const s = secret();
    if (!s) return;
    await clearSecret(s).catch((e) => notifyError(String(e)));
    void refetch();
  };

  const status = authStatus;

  return (
    <div class="claude-connect">
      <h3>{t("Connexion à Claude")}</h3>

      <div class="connect-state">
        <Show when={status()} fallback={<span class="muted">{t("Vérification de Claude Code…")}</span>}>
          {(s) => (
            <Show
              when={s().installed}
              fallback={
                <>
                  <span class="dot bad" /> {t("Claude Code n'est pas installé.")}{" "}
                  <a href="#" onClick={(e) => (e.preventDefault(), void fs.openExternal("https://code.claude.com"))}>
                    {t("Installer Claude Code")}
                  </a>
                </>
              }
            >
              <Show
                when={s().loggedIn}
                fallback={
                  <>
                    <span class="dot bad" /> {t("Non connecté")}
                    <Show when={s().error}>{(e) => <span class="muted"> · {e()}</span>}</Show>
                  </>
                }
              >
                <span class="dot ok" /> {t("Connecté")} · <strong>{methodText(s())}</strong>
                <Show when={s().orgName && !(s().email && s().orgName!.includes(s().email!)) && s().orgName}>{(o) => <span class="muted"> · {o()}</span>}</Show>
                <Show when={s().email}>{(m) => <div class="muted">{m()}</div>}</Show>
              </Show>
            </Show>
          )}
        </Show>
        <button class="link" disabled={authChecking()} onClick={() => void refreshAuth()}>
          {authChecking() ? t("Vérification…") : t("Revérifier")}
        </button>
      </div>

      <label class="connect-field">
        <span>{t("Méthode")}</span>
        <select value={provider()} onChange={(e) => void updateSetting("claude.provider", e.currentTarget.value as AuthProvider)}>
          <For each={PROVIDERS}>{(p) => <option value={p}>{t(PROVIDER_LABELS[p])}</option>}</For>
        </select>
      </label>
      <p class="muted small">{t(HELP[provider()])}</p>

      <Show when={provider() === "subscription"}>
        <div class="connect-actions">
          <button class="primary" onClick={() => void loginInTerminal("claudeai")}>
            {status()?.loggedIn ? t("Changer de compte Claude") : t("Se connecter avec un compte Claude")}
          </button>
          <button onClick={() => void loginInTerminal("console")}>{t("Console Anthropic")}</button>
          <Show when={status()?.loggedIn && (status()?.authMethod === "claude.ai" || status()?.authMethod === "console")}>
            <button onClick={() => void logout()}>{t("Se déconnecter")}</button>
          </Show>
        </div>
        <p class="muted small">{t("Un terminal s'ouvre : suivez les étapes dans le navigateur, l'état se met à jour à la fin.")}</p>
      </Show>

      <Show when={provider() === "token"}>
        <div class="connect-actions">
          <button onClick={() => void loginInTerminal("setupToken")}>{t("Générer un jeton (claude setup-token)")}</button>
        </div>
      </Show>

      <Show when={provider() === "bedrock" || provider() === "vertex"}>
        <label class="connect-field">
          <span>{t("Région")}</span>
          <input
            value={settings["claude.cloudRegion"]}
            placeholder={provider() === "bedrock" ? "us-east-1" : "us-east5"}
            onChange={(e) => void updateSetting("claude.cloudRegion", e.currentTarget.value.trim())}
          />
        </label>
      </Show>
      <Show when={provider() === "vertex"}>
        <label class="connect-field">
          <span>{t("Projet")}</span>
          <input value={settings["claude.vertexProject"]} onChange={(e) => void updateSetting("claude.vertexProject", e.currentTarget.value.trim())} />
        </label>
      </Show>
      <Show when={provider() === "foundry"}>
        <label class="connect-field">
          <span>{t("Ressource")}</span>
          <input value={settings["claude.foundryResource"]} onChange={(e) => void updateSetting("claude.foundryResource", e.currentTarget.value.trim())} />
        </label>
      </Show>

      <Show when={secret()}>
        <label class="connect-field">
          <span>{t(SECRET_LABELS[provider()].label)}</span>
          <input
            type="password"
            autocomplete="off"
            spellcheck={false}
            value={value()}
            placeholder={hasSecret() ? t("•••••••• enregistrée — saisir pour remplacer") : SECRET_LABELS[provider()].placeholder}
            onInput={(e) => setValue(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && void save()}
          />
        </label>
        <div class="connect-actions">
          <button class="primary" disabled={!value().trim()} onClick={() => void save()}>
            {t("Enregistrer dans le coffre")}
          </button>
          <Show when={hasSecret()}>
            <button onClick={() => void remove()}>{t("Retirer")}</button>
          </Show>
        </div>
      </Show>

      <div class="connect-actions">
        <button disabled={testing() || !status()?.installed} onClick={() => void testConnection()}>
          {testing() ? t("Test en cours…") : t("Tester la connexion")}
        </button>
        <Show when={props.onClose && status()?.loggedIn}>
          <button onClick={() => props.onClose?.()}>{t("Fermer")}</button>
        </Show>
      </div>
      <Show when={testReport()}>
        {(r) => (
          <p class={`connect-test ${r().ok ? "ok" : "bad"}`}>
            {r().ok
              ? t("Connexion réussie en {s} s ({model}).", { s: (r().durationMs / 1000).toFixed(1), model: r().model ?? "?" })
              : t("Échec : {message}", { message: r().message })}
          </p>
        )}
      </Show>
    </div>
  );
}
