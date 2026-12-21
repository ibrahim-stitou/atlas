// Visionneuse de l'onglet actif quand ce n'est pas du texte : image (zoom), PDF (visionneuse du
// moteur web), audio, vidéo, ou binaire inconnu (signature et aperçu hexadécimal).
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { t as tx } from "../lib/i18n";
import { notifyError } from "../lib/notify";
import { settings } from "../lib/settings";
import { binarySignature, formatSize, hexDump, type ViewerInfo } from "../lib/viewerLogic";
import { activePath, activeViewer } from "../lib/workspace";

export function FileViewer() {
  return (
    <Show when={activeViewer()} keyed>
      {(info) => <Viewer info={info} path={activePath()!} />}
    </Show>
  );
}

function Viewer(props: { info: ViewerInfo; path: string }) {
  const src = () => convertFileSrc(props.info.key, "atlas-file");
  const locale = () => (settings["workbench.language"] === "en" ? "en" : "fr");
  const [dims, setDims] = createSignal<string | null>(null);
  const systemOpen = () => invoke("viewer_system_open", { path: props.path }).catch((e) => notifyError(String(e)));
  const reveal = () => invoke("reveal_path", { path: props.path }).catch((e) => notifyError(String(e)));
  return (
    <div class="file-viewer" role="region" aria-label={tx("Visionneuse")}>
      <div class="file-viewer-head">
        <span class="file-viewer-kind">{kindLabel(props.info.kind)}</span>
        <span>{formatSize(props.info.size, locale())}</span>
        <Show when={dims()}>
          <span>{dims()}</span>
        </Show>
        <span class="file-viewer-spacer" />
        <Show when={props.info.systemOpen}>
          <button onClick={systemOpen} title={tx("Ouvrir avec l'application par défaut du système")}>
            {tx("Ouvrir dans l'application")}
          </button>
        </Show>
        <button onClick={reveal}>{tx("Afficher dans l'explorateur")}</button>
      </div>
      <Switch>
        <Match when={props.info.kind === "image"}>
          <ImageView src={src()} onSize={setDims} />
        </Match>
        <Match when={props.info.kind === "pdf"}>
          <iframe class="file-viewer-pdf" src={src()} title={tx("Document PDF")} />
        </Match>
        <Match when={props.info.kind === "audio"}>
          <div class="file-viewer-center">
            <audio controls src={src()} />
          </div>
        </Match>
        <Match when={props.info.kind === "video"}>
          <div class="file-viewer-center">
            <video controls src={src()} class="file-viewer-video" />
          </div>
        </Match>
        <Match when={props.info.kind === "binary"}>
          <BinaryView info={props.info} />
        </Match>
      </Switch>
    </div>
  );
}

function kindLabel(kind: ViewerInfo["kind"]) {
  return { image: tx("Image"), pdf: "PDF", audio: tx("Audio"), video: tx("Vidéo"), binary: tx("Fichier binaire") }[kind];
}

/** Image : ajustée à la fenêtre, ou à sa taille réelle et agrandie (Ctrl+molette, boutons). */
function ImageView(props: { src: string; onSize: (s: string) => void }) {
  // `null` : ajustée à la place disponible ; sinon facteur de zoom.
  const [zoom, setZoom] = createSignal<number | null>(null);
  const step = (factor: number, img?: HTMLImageElement) => {
    const current = zoom() ?? (img ? img.clientWidth / Math.max(1, img.naturalWidth) : 1);
    setZoom(Math.min(32, Math.max(0.05, current * factor)));
  };
  let img!: HTMLImageElement;
  return (
    <>
      <div class="file-viewer-tools">
        <button classList={{ on: zoom() === null }} onClick={() => setZoom(null)}>
          {tx("Ajuster")}
        </button>
        <button classList={{ on: zoom() === 1 }} onClick={() => setZoom(1)}>
          100 %
        </button>
        <button onClick={() => step(1 / 1.25, img)} aria-label={tx("Zoom arrière")}>
          −
        </button>
        <button onClick={() => step(1.25, img)} aria-label={tx("Zoom avant")}>
          +
        </button>
        <Show when={zoom() !== null}>
          <span>{Math.round(zoom()! * 100)} %</span>
        </Show>
      </div>
      <div
        class="file-viewer-image"
        classList={{ fit: zoom() === null }}
        onWheel={(e) => {
          if (!e.ctrlKey) return;
          e.preventDefault();
          step(e.deltaY < 0 ? 1.1 : 1 / 1.1, img);
        }}
      >
        <img
          ref={img}
          src={props.src}
          alt=""
          draggable={false}
          style={zoom() === null ? undefined : { width: `${img?.naturalWidth * zoom()!}px`, "max-width": "none", "max-height": "none" }}
          onLoad={() => props.onSize(`${img.naturalWidth} × ${img.naturalHeight} px`)}
          onError={() => notifyError(tx("Image illisible : format non pris en charge par le moteur d'affichage."))}
        />
      </div>
    </>
  );
}

/** Binaire inconnu : signature reconnue et premiers octets. */
function BinaryView(props: { info: ViewerInfo }) {
  const rows = createMemo(() => hexDump(props.info.head ?? []));
  const signature = () => binarySignature(props.info.head);
  return (
    <div class="file-viewer-binary">
      <p>
        {tx("Ce fichier n'est pas du texte : Atlas ne peut pas le modifier.")}
        <Show when={signature()}> {tx("Type reconnu : {type}.", { type: tx(signature()!) })}</Show>
      </p>
      <Show when={rows().length}>
        <p class="file-viewer-note">{tx("Premiers octets ({count}) :", { count: String((props.info.head ?? []).length) })}</p>
        <pre class="file-viewer-hex">
          <For each={rows()}>
            {(r) => (
              <div>
                <span class="hex-offset">{r.offset}</span> <span>{r.hex.padEnd(47)}</span> <span class="hex-ascii">{r.ascii}</span>
              </div>
            )}
          </For>
        </pre>
      </Show>
    </div>
  );
}
