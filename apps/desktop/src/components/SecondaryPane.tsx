// Volet de droite : seconde vue modifiable d'un onglet, ou aperçu Markdown en direct.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js";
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
          <Show when={side().kind === "split"} fallback={<MarkdownPreview path={side().path} />}>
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

function MarkdownPreview(props: { path: string }) {
  const [text, setText] = createSignal(docText(props.path) ?? "");
  let timer = 0;
  // Rendu limité à ~6 fois par seconde pendant la frappe.
  createEffect(
    on([editTick, () => props.path], () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => setText(docText(props.path) ?? ""), 150);
    }),
  );
  onCleanup(() => clearTimeout(timer));
  const html = createMemo(() => DOMPurify.sanitize(marked.parse(text(), { async: false })));
  let article!: HTMLElement;
  // Images locales (`![](img/schema.png)`) : servies par le protocole de la visionneuse.
  const local = new Map<string, Promise<string>>();
  createEffect(
    on(html, () => {
      for (const img of article.querySelectorAll("img")) {
        const src = img.getAttribute("src") ?? "";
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
