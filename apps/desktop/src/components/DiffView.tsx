// Diff côte à côte : version HEAD (gauche) et fichier sur disque (droite), en lecture seule.
import { MergeView } from "@codemirror/merge";
import { EditorState, type Extension } from "@codemirror/state";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView, highlightActiveLine, lineNumbers } from "@codemirror/view";
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { fs, git } from "../lib/ipc";
import { loadLanguage } from "../lib/languages";
import { baseName } from "../lib/paths";
import { settings } from "../lib/settings";
import { normalizeEol } from "../lib/text";
import { editorTheme } from "../lib/theme";
import { openFile, setError } from "../lib/workspace";

/** Fichier dont le diff est affiché, ou null. */
export const [diffTarget, setDiffTarget] = createSignal<string | null>(null);

export function DiffView() {
  let host!: HTMLDivElement;
  let view: MergeView | undefined;
  const [stats, setStats] = createSignal("");

  const destroy = () => {
    view?.destroy();
    view = undefined;
  };
  onCleanup(destroy);

  createEffect(
    on(diffTarget, async (path) => {
      destroy();
      setStats("");
      if (!path) return;
      try {
        const [head, current, lang] = await Promise.all([
          git.headText(path).catch(() => null),
          fs.readFile(path).catch(() => ""),
          loadLanguage(path),
        ]);
        if (diffTarget() !== path) return;
        const ext: Extension[] = [
          lineNumbers(),
          highlightActiveLine(),
          editorTheme(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.theme({ "&": { fontSize: `${settings["editor.fontSize"]}px` } }),
          lang ?? [],
        ];
        view = new MergeView({
          a: { doc: normalizeEol(head ?? ""), extensions: ext },
          b: { doc: normalizeEol(current), extensions: ext },
          parent: host,
          gutter: true,
          highlightChanges: true,
          collapseUnchanged: { margin: 3, minSize: 8 },
        });
        const n = view.chunks.length;
        setStats(head === null ? "nouveau fichier" : `${n} bloc${n > 1 ? "s" : ""} modifié${n > 1 ? "s" : ""}`);
      } catch (e) {
        setError(String(e));
        setDiffTarget(null);
      }
    }),
  );

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && diffTarget()) setDiffTarget(null);
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  return (
    <div class="diff-view" classList={{ hidden: !diffTarget() }}>
      <Show when={diffTarget()}>
        {(path) => (
          <header class="diff-header">
            <span class="diff-title" title={path()}>
              {baseName(path())} <span class="muted">HEAD ↔ arbre de travail · {stats()}</span>
            </span>
            <span class="spacer" />
            <button
              onClick={() => {
                const p = path();
                setDiffTarget(null);
                void openFile(p);
              }}
            >
              Ouvrir le fichier
            </button>
            <button title="Fermer (Échap)" onClick={() => setDiffTarget(null)}>
              ×
            </button>
          </header>
        )}
      </Show>
      <div class="diff-body" ref={host} />
    </div>
  );
}
