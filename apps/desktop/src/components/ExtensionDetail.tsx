// Fiche d'une extension, ouverte d'un clic dans la vue Extensions : on n'installe une extension
// qu'après avoir vu ses droits, ce qu'Atlas en utilisera et son README. Trois sources :
// - catalogue Atlas : versions et compatibilité, analyse automatique, captures d'écran ;
// - Open VSX : éditeur, licence, téléchargements, contributions du paquet (`package.json`) ;
// - extension installée : manifeste, droits accordés, état, README du dossier.
import DOMPurify from "dompurify";
import { marked } from "marked";
import { createResource, createEffect, For, on, Show } from "solid-js";
import {
  appVersion,
  busy,
  chooseActivation,
  contributions,
  extensionIndex,
  grantPermissions,
  indexDetails,
  indexImage,
  indexUpdates,
  installed,
  installedReadme,
  installFromIndex,
  installFromOpenVsx,
  openVsxDetails,
  openVsxUpdates,
  uninstallExtension,
} from "../lib/extensions";
import { claudeSummary, compareVersions, describePermission, type ExtensionManifest, type IndexExtension, latestCompatible, satisfies } from "../lib/extensionsLogic";
import { t as tx } from "../lib/i18n";
import { notifyInfo } from "../lib/notify";
import { settings } from "../lib/settings";
import { workspace } from "../lib/workspace";
import { Download, Power, ShieldCheck, Trash2 } from "./Icons";

/** Ce que la fiche montre : une extension du catalogue, d'Open VSX, ou une extension installée. */
export type DetailTarget = { kind: "index"; entry: IndexExtension } | { kind: "openvsx"; id: string; name?: string } | { kind: "installed"; id: string };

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

export function ExtensionDetail(props: { target: DetailTarget; onBack: () => void }) {
  const t = props.target;
  return (
    <div class="ext-detail" onClick={onLink}>
      <button class="ext-back" onClick={() => props.onBack()}>
        ← {tx("Extensions")}
      </button>
      {t.kind === "index" ? <IndexDetail entry={t.entry} /> : t.kind === "openvsx" ? <OpenVsxDetail id={t.id} name={t.name} /> : <InstalledDetail id={t.id} onGone={props.onBack} />}
    </div>
  );
}

// Un lien ne doit pas faire naviguer la fenêtre : il est copié.
function onLink(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault();
  if (/^https?:/i.test(a.href)) void navigator.clipboard.writeText(a.href).then(() => notifyInfo(tx("Lien copié : {lien}", { lien: a.href })));
}

const compact = () => new Intl.NumberFormat(settings["workbench.language"], { notation: "compact", maximumFractionDigits: 1 });

function Readme(props: { text?: string }) {
  return (
    <Show when={props.text}>
      <div class="markdown-preview ext-detail-readme" innerHTML={md(props.text!)} />
    </Show>
  );
}

/** Droits demandés ; pour une extension installée, ceux qui ne sont pas encore accordés sont signalés. */
function Permissions(props: { permissions: string[]; main: boolean; granted?: string[] }) {
  return (
    <>
      <h3 class="ext-section">{tx("Droits demandés")}</h3>
      <ul class="ext-detail-list">
        <Show when={props.main}>
          <li>{tx("exécuter son code WebAssembly dans le bac à sable d'Atlas")}</li>
        </Show>
        <For
          each={props.permissions}
          fallback={
            <Show when={!props.main}>
              <li>{tx("aucun")}</li>
            </Show>
          }
        >
          {(p) => (
            <li>
              {tx(describePermission(p))}
              <Show when={props.granted && !props.granted.includes(p)}>
                {" "}· <span class="ext-state">{tx("non accordé")}</span>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </>
  );
}

/** Ce qu'Atlas utilise du paquet, et ce qu'il en ignore (code d'une extension VS Code…). */
function Usage(props: { manifest: ExtensionManifest; title: string }) {
  const nothing = () => contributions(props.manifest) === "aucune contribution utilisable";
  return (
    <>
      <h3 class="ext-section">{props.title}</h3>
      <p class="ext-detail-text" classList={{ "ext-detail-alert": nothing() }}>
        {tx(contributions(props.manifest))}
      </p>
      <Show when={props.manifest.unsupported.length}>
        <h3 class="ext-section">{tx("Ignoré par Atlas")}</h3>
        <p class="ext-detail-text">{props.manifest.unsupported.join(" · ")}</p>
        <Show when={props.manifest.kind === "vsix" && props.manifest.unsupported.includes("code de l'extension")}>
          <p class="ext-detail-text">{tx("Atlas n'exécute pas le code des extensions VS Code : seules leurs contributions déclaratives (thèmes, langages, grammaires, snippets) sont reprises.")}</p>
        </Show>
      </Show>
    </>
  );
}

/** Extension d'Open VSX : fiche lue en entier avant de proposer l'installation. */
function OpenVsxDetail(props: { id: string; name?: string }) {
  const [d] = createResource(() => props.id, openVsxDetails);
  const [icon] = createResource(() => d()?.icon, indexImage);
  const current = () => installed().find((e) => e.id === props.id.toLowerCase());
  const action = () => {
    const v = d()?.version;
    if (!v) return null;
    const c = current();
    if (!c) return `${tx("Installer")} ${v}`;
    return compareVersions(v, c.version) > 0 ? `${tx("Mettre à jour")} ${v}` : null;
  };
  const date = (iso: string) => {
    const when = new Date(iso);
    return Number.isNaN(when.getTime()) ? "" : when.toLocaleDateString(settings["workbench.language"]);
  };
  return (
    <>
      <div class="ext-detail-head">
        <Show when={icon()}>{(s) => <img class="ext-detail-icon" src={s()} alt="" />}</Show>
        <div>
          <h2 class="ext-detail-name">{d()?.displayName ?? props.name ?? props.id}</h2>
          <div class="ext-detail-meta">{props.id} · Open VSX</div>
        </div>
      </div>
      <Show when={d.loading}>
        <p class="empty">{tx("Lecture de la fiche sur Open VSX…")}</p>
      </Show>
      <Show when={d.error}>
        <p class="empty">{tx("Fiche indisponible : {erreur}", { erreur: String(d.error) })}</p>
      </Show>
      <Show when={d()}>
        {(x) => (
          <>
            <div class="ext-detail-meta">
              <span title={x().verified ? tx("Éditeur vérifié par Open VSX") : tx("Éditeur non vérifié par Open VSX")}>
                {x().publisher}
                {x().verified ? " ✓" : ""}
              </span>
              <Show when={x().license}> · {x().license}</Show> · {tx("{n} téléchargements", { n: compact().format(x().downloads) })}
              <Show when={x().rating !== undefined && x().reviews}>
                {" "}· ★ {x().rating!.toLocaleString(settings["workbench.language"], { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ({x().reviews})
              </Show>
              <Show when={current()}> · {tx("installée : {version}", { version: current()!.version })}</Show>
            </div>
            <p class="ext-detail-description">{x().description}</p>
            <div class="ext-detail-actions">
              <Show when={action()} fallback={<span class="ext-detail-note">{tx("À jour")}</span>}>
                <button class="ext-install" disabled={busy() === props.id} title={tx("Télécharger {version} depuis Open VSX", { version: x().version })} onClick={() => void installFromOpenVsx(props.id)}>
                  <Download size={12} />
                  <span>{busy() === props.id ? tx("Installation…") : action()}</span>
                </button>
              </Show>
              <Show when={x().repository}>
                <a class="ext-detail-link" href={x().repository}>
                  {tx("Code source")}
                </a>
              </Show>
              <Show when={x().homepage && x().homepage !== x().repository}>
                <a class="ext-detail-link" href={x().homepage}>
                  {tx("Site")}
                </a>
              </Show>
            </div>
            <Show when={x().manifest} fallback={<p class="ext-detail-text ext-detail-alert">{tx("Manifeste illisible : Atlas ne peut pas dire ce que l'extension apporterait.")}</p>}>
              {(m) => <Usage manifest={m()} title={tx("Ce qu'Atlas utilisera")} />}
            </Show>
            <Show when={x().categories.length}>
              <h3 class="ext-section">{tx("Catégories")}</h3>
              <p class="ext-detail-text">{x().categories.join(" · ")}</p>
            </Show>
            <h3 class="ext-section">{tx("Versions")}</h3>
            <p class="ext-detail-text">
              {x().versions.join(" · ") || x().version}
              <Show when={date(x().published)}> · {tx("dernière publiée le {date}", { date: date(x().published) })}</Show>
            </p>
            <Readme text={x().readme} />
          </>
        )}
      </Show>
    </>
  );
}

/** Extension installée : état, droits accordés, contributions, actions et README local. */
function InstalledDetail(props: { id: string; onGone: () => void }) {
  const ext = () => installed().find((e) => e.id === props.id);
  // Désinstallée depuis la fiche : retour à la liste.
  createEffect(on(ext, (e, prev) => prev && !e && props.onGone(), { defer: true }));
  const [readme] = createResource(() => props.id, (id) => installedReadme(id).catch(() => ""));
  const indexUpdate = () => indexUpdates().find((u) => u.ext.id === props.id);
  const vsxUpdate = () => openVsxUpdates().find((u) => u.ext.id === props.id);
  const state = (e: NonNullable<ReturnType<typeof ext>>) =>
    e.blocked
      ? tx("bloquée : {raison}", { raison: e.blocked })
      : { enabled: tx("activée"), disabled: tx("désactivée"), projectDisabled: tx("désactivée dans ce projet"), projectEnabled: tx("activée dans ce projet") }[e.activation];
  const origin = (e: NonNullable<ReturnType<typeof ext>>) => (e.source === "open-vsx" ? "Open VSX" : extensionIndex().some((i) => i.id === e.id) ? tx("catalogue Atlas") : "");
  return (
    <Show when={ext()}>
      {(e) => (
        <>
          <h2 class="ext-detail-name">{e().displayName}</h2>
          <div class="ext-detail-meta">
            {e().id} · {e().version}
            <Show when={e().publisher}> · {e().publisher}</Show> · {e().kind === "vsix" ? tx("extension VS Code") : tx("extension Atlas")}
            <Show when={origin(e())}> · {origin(e())}</Show>
          </div>
          <p class="ext-detail-description">{e().description}</p>
          <p class="ext-detail-text" classList={{ "ext-detail-alert": !!e().blocked }}>
            {state(e())}
          </p>
          <div class="ext-detail-actions">
            <Show when={indexUpdate()}>
              {(u) => (
                <button class="ext-install" disabled={busy() === e().id} title={tx("Télécharger {version} depuis le catalogue Atlas (somme SHA-256 vérifiée)", { version: u().version })} onClick={() => void installFromIndex(e().id, u().version)}>
                  <Download size={12} />
                  <span>{busy() === e().id ? tx("Installation…") : `${tx("Mettre à jour")} ${u().version}`}</span>
                </button>
              )}
            </Show>
            <Show when={!indexUpdate() && vsxUpdate()}>
              {(u) => (
                <button class="ext-install" disabled={busy() === e().id} title={tx("Télécharger {version} depuis Open VSX", { version: u().version })} onClick={() => void installFromOpenVsx(e().id)}>
                  <Download size={12} />
                  <span>{busy() === e().id ? tx("Installation…") : `${tx("Mettre à jour")} ${u().version}`}</span>
                </button>
              )}
            </Show>
            <Show when={e().enabled && e().blocked === "droits non accordés"}>
              <button class="ext-detail-button" disabled={busy() === e().id} onClick={() => void grantPermissions(e())}>
                <ShieldCheck size={12} />
                <span>{tx("Accorder les droits")}</span>
              </button>
            </Show>
            <button class="ext-detail-button" disabled={busy() === e().id} title={workspace() ? tx("Activer ou désactiver, dans ce projet ou partout") : undefined} onClick={() => chooseActivation(e())}>
              <Power size={12} />
              <span>{workspace() ? tx("Activer ou désactiver…") : e().enabled ? tx("Désactiver") : tx("Activer")}</span>
            </button>
            <button class="ext-detail-button" disabled={busy() === e().id} onClick={() => void uninstallExtension(e())}>
              <Trash2 size={12} />
              <span>{tx("Désinstaller")}</span>
            </button>
          </div>
          <Permissions permissions={e().permissions} main={!!e().main} granted={settings["extensions.granted"][e().id] ?? []} />
          <Usage manifest={e()} title={tx("Ce qu'Atlas utilise")} />
          <Readme text={readme()} />
        </>
      )}
    </Show>
  );
}

/** Extension du catalogue Atlas : versions, compatibilité et analyse automatique. */
function IndexDetail(props: { entry: IndexExtension }) {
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
  return (
    <>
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

      <Readme text={details()?.readme} />
    </>
  );
}
