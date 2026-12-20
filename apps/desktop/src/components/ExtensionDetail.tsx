// Fiche d'une extension du catalogue Atlas : versions et compatibilité, droits demandés,
// contributions, captures d'écran et README.
import DOMPurify from "dompurify";
import { marked } from "marked";
import { createResource, For, Show } from "solid-js";
import { appVersion, busy, indexDetails, indexImage, installed, installFromIndex } from "../lib/extensions";
import { claudeSummary, describePermission, type IndexExtension, latestCompatible, satisfies } from "../lib/extensionsLogic";
import { t as tx } from "../lib/i18n";
import { notifyInfo } from "../lib/notify";
import { Download } from "./Icons";

// Le panneau n'affiche pas d'image distante : celles du README sont retirées, les captures passent par Atlas.
const md = (text: string) => DOMPurify.sanitize(marked.parse(text || "", { async: false }) as string, { FORBID_TAGS: ["img", "picture", "source", "video", "audio", "iframe", "form"] });

/** Libellé d'une contribution du manifeste. */
const CONTRIBUTES: Record<string, string> = {
  themes: "thèmes",
  iconThemes: "thèmes d'icônes",
  languages: "langages",
  grammars: "grammaires",
  snippets: "snippets",
  configuration: "paramètres",
  commands: "commandes",
  views: "vues",
  languageServers: "serveurs de langage",
  languageFeatures: "fonctions de langage",
  claude: "plugin Claude Code",
  contextProviders: "mentions @",
  agentChecks: "vérifications du lot de Claude",
  claudeActions: "actions Claude",
};

export function ExtensionDetail(props: { entry: IndexExtension; onBack: () => void }) {
  const [details] = createResource(() => props.entry.id, indexDetails);
  const latest = () => latestCompatible(props.entry, appVersion());
  const current = () => installed().find((e) => e.id === props.entry.id);
  const action = () => {
    const l = latest();
    if (!l) return null;
    const c = current();
    if (!c) return { label: tx("Installer"), version: l.version };
    return c.version === l.version ? null : { label: tx("Mettre à jour"), version: l.version };
  };
  // Un lien ne doit pas faire naviguer la fenêtre : il est copié.
  const onLink = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    if (/^https?:/i.test(a.href)) void navigator.clipboard.writeText(a.href).then(() => notifyInfo(tx("Lien copié : {lien}", { lien: a.href })));
  };

  return (
    <div class="ext-detail" onClick={onLink}>
      <button class="ext-back" onClick={() => props.onBack()}>
        ← {tx("Extensions")}
      </button>
      <h2 class="ext-detail-name">{props.entry.displayName}</h2>
      <div class="ext-detail-meta">
        {props.entry.id}
        <Show when={details()?.license}> · {details()!.license}</Show>
        <Show when={current()}> · {tx("installée : {version}", { version: current()!.version })}</Show>
      </div>
      <p class="ext-detail-description">{props.entry.description}</p>
      <div class="ext-detail-actions">
        <Show when={action()} fallback={<span class="ext-detail-note">{latest() ? tx("À jour") : tx("demande Atlas {version}", { version: props.entry.versions[0].engine ?? "?" })}</span>}>
          <button class="ext-install" disabled={busy() === props.entry.id} title={tx("Installer depuis le catalogue Atlas (somme SHA-256 vérifiée)")} onClick={() => void installFromIndex(props.entry.id, action()!.version)}>
            <Download size={12} />
            <span>{busy() === props.entry.id ? tx("Installation…") : `${action()!.label} ${action()!.version}`}</span>
          </button>
        </Show>
        <Show when={props.entry.repository}>
          <a class="ext-detail-link" href={props.entry.repository}>
            {tx("Code source")}
          </a>
        </Show>
      </div>

      <Show when={props.entry.claude}>
        {(c) => (
          <>
            <h3 class="ext-section">{tx("Pour Claude Code")}</h3>
            <p class="ext-detail-text">{claudeSummary(c())}</p>
          </>
        )}
      </Show>

      <Show when={details.error}>
        <p class="empty">{tx("Fiche indisponible : {erreur}", { erreur: String(details.error) })}</p>
      </Show>
      <Show when={details()}>
        {(d) => (
          <>
            <h3 class="ext-section">{tx("Droits demandés")}</h3>
            <ul class="ext-detail-list">
              <Show when={d().main}>
                <li>{tx("exécuter son code WebAssembly dans le bac à sable d'Atlas")}</li>
              </Show>
              <For each={d().permissions} fallback={<Show when={!d().main}><li>{tx("aucun")}</li></Show>}>
                {(p) => <li>{tx(describePermission(p))}</li>}
              </For>
            </ul>
            <Show when={d().warnings.length}>
              <h3 class="ext-section">{tx("Points d'attention")}</h3>
              <p class="ext-detail-text">{tx("Relevés par l'analyse automatique du catalogue ; à vérifier avant d'installer.")}</p>
              <ul class="ext-detail-list ext-detail-warnings">
                <For each={d().warnings}>{(w) => <li>{w}</li>}</For>
              </ul>
            </Show>
            <Show when={d().contributes.length}>
              <h3 class="ext-section">{tx("Contributions")}</h3>
              <p class="ext-detail-text">{d().contributes.map((c) => tx(CONTRIBUTES[c] ?? c)).join(" · ")}</p>
            </Show>
            <Show when={d().screenshots.length}>
              <h3 class="ext-section">{tx("Captures")}</h3>
              <For each={d().screenshots}>
                {(url) => {
                  const [src] = createResource(() => url, indexImage);
                  return <Show when={src()}>{(s) => <img class="ext-detail-shot" src={s()} alt="" />}</Show>;
                }}
              </For>
            </Show>
          </>
        )}
      </Show>

      <h3 class="ext-section">{tx("Versions")}</h3>
      <ul class="ext-detail-list">
        <For each={props.entry.versions}>
          {(v) => (
            <li>
              {v.version} · {satisfies(appVersion(), v.engine) ? tx("compatible") : tx("demande Atlas {version}", { version: v.engine ?? "?" })}
            </li>
          )}
        </For>
      </ul>

      <Show when={details()?.readme}>
        <div class="markdown-preview ext-detail-readme" innerHTML={md(details()!.readme)} />
      </Show>
    </div>
  );
}
