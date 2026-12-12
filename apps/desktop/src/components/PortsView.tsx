// Onglet Ports : ports TCP en écoute ouverts par les processus lancés depuis Atlas.
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { t } from "../lib/i18n";
import { fs, system, type ListeningPort } from "../lib/ipc";
import { notify, notifyInfo } from "../lib/notify";
import { panelTab, terminalVisible } from "../lib/ui";

export const [ports, setPorts] = createSignal<ListeningPort[]>([]);

const host = (p: ListeningPort) => (p.address === "0.0.0.0" || p.address === "::" ? "localhost" : p.address.includes(":") ? `[${p.address}]` : p.address);
const urlOf = (p: ListeningPort) => `http://${host(p)}:${p.port}`;
const openPort = (p: ListeningPort) => void fs.openExternal(urlOf(p));

let known: Set<number> | null = null;

async function refresh() {
  const list = await system.listeningPorts().catch(() => null);
  if (!list) return;
  // Un nouveau serveur (après le premier relevé) : proposer de l'ouvrir.
  if (known)
    for (const p of list)
      if (!known.has(p.port))
        notify(t("{process} écoute sur le port {port}.", { process: p.process || "?", port: String(p.port) }), {
          key: "ports.new",
          actions: [{ label: t("Ouvrir dans le navigateur"), run: () => openPort(p) }],
        });
  known = new Set(list.map((p) => p.port));
  setPorts(list);
}

export function PortsView() {
  let timer = 0;
  const loop = async () => {
    clearTimeout(timer);
    await refresh();
    clearTimeout(timer);
    // Plus souvent quand le panneau est ouvert (un serveur vient souvent d'y être lancé).
    timer = window.setTimeout(loop, terminalVisible() ? (panelTab() === "ports" ? 2500 : 5000) : 20000);
  };
  // Relevé immédiat à l'ouverture du panneau ou de l'onglet, puis au nouveau rythme.
  createEffect(on([terminalVisible, panelTab], () => void loop()));
  onCleanup(() => clearTimeout(timer));

  return (
    <div class="ports-view">
      <Show when={ports().length} fallback={<p class="muted ports-empty">{t("Aucun port ouvert par les terminaux, tâches ou processus lancés depuis Atlas.")}</p>}>
        <table class="ports-table">
          <thead>
            <tr>
              <th>{t("Port")}</th>
              <th>{t("Adresse")}</th>
              <th>{t("Processus")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <For each={ports()}>
              {(p) => (
                <tr onDblClick={() => openPort(p)}>
                  <td class="ports-port">{p.port}</td>
                  <td>
                    <a href={urlOf(p)} onClick={(e) => (e.preventDefault(), openPort(p))}>
                      {urlOf(p)}
                    </a>
                    <Show when={p.address === "0.0.0.0" || p.address === "::"}>
                      <span class="muted small"> · {t("accessible depuis le réseau")}</span>
                    </Show>
                  </td>
                  <td>
                    {p.process} <span class="muted small">PID {p.pid}</span>
                  </td>
                  <td class="ports-actions">
                    <button onClick={() => openPort(p)}>{t("Ouvrir dans le navigateur")}</button>
                    <button
                      onClick={() =>
                        void navigator.clipboard.writeText(urlOf(p)).then(() => notifyInfo(t("Adresse copiée : {url}", { url: urlOf(p) })))
                      }
                    >
                      {t("Copier l'adresse")}
                    </button>
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
    </div>
  );
}
