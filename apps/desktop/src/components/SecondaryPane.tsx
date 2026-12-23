// Volet de droite : seconde vue modifiable d'un onglet, ou aperçu Markdown en direct.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js";
import { t as tx } from "../lib/i18n";
import { baseName, norm, resolveRelative } from "../lib/paths";
import type { ViewerInfo } from "../lib/viewerLogic";
import { closeSecondary, docText, editTick, mountSplit, openFile, secondary } from "../lib/workspace";

export function SecondaryPane() {
  return (
    <Show when={secondary()}>
      {(side) => (
        <div class="secondary-pane">
          <div class="secondary-head">
            <span class="secondary-title" title={side().path}>
              {side().kind === "preview" ? "Aperçu · " : ""}
              {baseName(side().path)}
            </span>
            <button class="icon" title="Fermer le volet" onClick={closeSecondary}>
              ×
            </button>
          </div>
          <Show when={side().kind === "split"} fallback={isSvg(side().path) ? <SvgPreview path={side().path} /> : <MarkdownPreview path={side().path} />}>
            <SplitEditor path={side().path} />
          </Show>
        </div>
      )}
    </Show>
  );
}

function SplitEditor(props: { path: string }) {
  let host!: HTMLDivElement;
  // Recréée seulement si le fichier montré change (pas à chaque renommage d'objet).
  createEffect(
    on(
      () => norm(props.path),
      () => {
        const dispose = mountSplit(host, props.path);
        onCleanup(dispose);
      },
    ),
  );
  return <div class="editor split-editor" ref={host} />;
}

marked.setOptions({ gfm: true, breaks: false });

/** Images HTTPS déjà téléchargées, partagées entre les aperçus. */
const remote = new Map<string, Promise<string>>();

const isSvg = (path: string) => /\.svg$/i.test(path);

/** Texte de l'onglet, relu au plus ~6 fois par seconde pendant la frappe. */
function liveText(path: () => string) {
  const [text, setText] = createSignal(docText(path()) ?? "");
  let timer = 0;
  createEffect(
    on([editTick, path], () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => setText(docText(path()) ?? ""), 150);
    }),
  );
  onCleanup(() => clearTimeout(timer));
  return text;
}

/** Aperçu SVG en direct : affiché comme une image, donc sans exécuter ses scripts. */
function SvgPreview(props: { path: string }) {
  const text = liveText(() => props.path);
  const [size, setSize] = createSignal("");
  const [zoom, setZoom] = createSignal(1);
  const src = createMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text())}`);
  return (
    <div class="svg-preview">
      <div class="svg-preview-bar">
        <span>{size()}</span>
        <button class="icon" title={tx("Zoom arrière")} onClick={() => setZoom((z) => Math.max(0.125, z / 2))}>−</button>
        <span>{Math.round(zoom() * 100)} %</span>
        <button class="icon" title={tx("Zoom avant")} onClick={() => setZoom((z) => Math.min(16, z * 2))}>+</button>
        <button class="icon" title={tx("Taille réelle")} onClick={() => setZoom(1)}>1:1</button>
      </div>
      <div class="svg-preview-stage">
        <img
          src={src()}
          alt={baseName(props.path)}
          style={{ zoom: zoom() }}
          onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)}
          onError={() => setSize(tx("SVG invalide"))}
        />
      </div>
    </div>
  );
}

function MarkdownPreview(props: { path: string }) {
  const text = liveText(() => props.path);
  const html = createMemo(() => DOMPurify.sanitize(marked.parse(text(), { async: false })));
  let article!: HTMLElement;
  // Images locales (`![](img/schema.png)`) : servies par le protocole de la visionneuse.
  // Images HTTPS (captures, badges) : téléchargées par Atlas et montrées en `data:`.
  const local = new Map<string, Promise<string>>();
  createEffect(
    on(html, () => {
      for (const img of article.querySelectorAll("img")) {
        const src = img.getAttribute("src") ?? "";
        if (/^https:\/\//i.test(src)) {
          img.removeAttribute("src");
          let url = remote.get(src);
          if (!url) {
            url = invoke<string>("markdown_image", { url: src });
            remote.set(src, url);
            if (remote.size > 200) remote.delete(remote.keys().next().value!);
          }
          url.then((u) => img.setAttribute("src", u), () => img.setAttribute("alt", img.alt || src));
          continue;
        }
        if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) continue;
        const file = resolveRelative(props.path, decodeURIComponent(src.split(/[?#]/)[0]));
        img.removeAttribute("src");
        let url = local.get(file);
        if (!url) {
          url = invoke<ViewerInfo>("viewer_open", { path: file }).then((info) => convertFileSrc(info.key, "atlas-file"));
          local.set(file, url);
        }
        url.then((u) => img.setAttribute("src", u), () => img.setAttribute("alt", img.alt || file));
      }
    }),
  );

  // Les liens ne doivent pas faire naviguer la fenêtre : fichiers locaux ouverts dans l'éditeur.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView();
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return;
    const target = decodeURIComponent(href.split("#")[0]);
    if (target) void openFile(resolveRelative(props.path, target));
  };

  return <article ref={article} class="markdown-preview" onClick={onClick} innerHTML={html()} />;
}
