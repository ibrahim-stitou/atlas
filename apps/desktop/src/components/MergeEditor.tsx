// Vue de fusion à trois panneaux : le nôtre, le résultat (modifiable), le leur.
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { Chunk } from "@codemirror/merge";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, type Extension, type Range, Text } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { conflictExtension, mergeTarget, setMergeTarget } from "../lib/conflicts";
import { refreshGit, repo } from "../lib/git";
import { parseConflicts, resolveAll } from "../lib/gitLogic";
import { fs, git } from "../lib/ipc";
import { loadLanguage } from "../lib/languages";
import { notifyError, notifyInfo } from "../lib/notify";
import { baseName, relativeTo } from "../lib/paths";
import { settings } from "../lib/settings";
import { detectEol, normalizeEol } from "../lib/text";
import { activeTheme, editorTheme } from "../lib/theme";
import { docText, openFile, primaryView, reloadCleanTabs, saveDoc, tabPathOf, tabs } from "../lib/workspace";

const themeSlot = new Compartment();
const changed = Decoration.line({ class: "cm-merge-changed" });

/** Lignes de `text` qui diffèrent de `base`, surlignées. */
function changedLines(base: string | null, text: string): Extension {
  if (base === null) return [];
  const a = Text.of(base.split("\n"));
  const b = Text.of(text.split("\n"));
  const ranges: Range<Decoration>[] = [];
  for (const c of Chunk.build(a, b)) {
    if (c.toB <= c.fromB) continue;
    for (let l = b.lineAt(c.fromB).number; l <= b.lineAt(Math.max(c.fromB, c.toB - 1)).number; l++) ranges.push(changed.range(b.line(l).from));
  }
  return EditorView.decorations.of(Decoration.set(ranges, true));
}

export function MergeEditor() {
  let oursHost!: HTMLDivElement;
  let resultHost!: HTMLDivElement;
  let theirsHost!: HTMLDivElement;
  let views: EditorView[] = [];
  let result: EditorView | undefined;
  let eol: "\n" | "\r\n" = "\n";
  const [remaining, setRemaining] = createSignal(0);
  const [labels, setLabels] = createSignal<[string, string]>(["Nôtre", "Leur"]);

  const destroy = () => {
    for (const v of views) v.destroy();
    views = [];
    result = undefined;
  };
  onCleanup(destroy);
  const close = () => setMergeTarget(null);

  createEffect(on(activeTheme, () => views.forEach((v) => v.dispatch({ effects: themeSlot.reconfigure(editorTheme()) })), { defer: true }));

  createEffect(
    on(mergeTarget, async (path) => {
      destroy();
      const r = repo();
      if (!path || !r) return;
      try {
        const rel = relativeTo(r.root, path);
        const [sides, current, lang] = await Promise.all([
          git.conflictSides(r.root, rel),
          docText(tabPathOf(path)) ?? fs.readFile(path),
          loadLanguage(path),
        ]);
        if (mergeTarget() !== path) return;
        eol = detectEol(current) as "\n" | "\r\n";
        const text = normalizeEol(current);
        const first = parseConflicts(text)[0];
        setLabels([first?.oursLabel || "Nôtre", first?.theirsLabel || "Leur"]);
        const base: Extension[] = [
          lineNumbers(),
          themeSlot.of(editorTheme()),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorView.theme({ "&": { fontSize: `${settings["editor.fontSize"]}px`, height: "100%" } }),
          lang ?? [],
        ];
        const side = (host: HTMLElement, doc: string | null) =>
          new EditorView({
            parent: host,
            state: EditorState.create({
              doc: normalizeEol(doc ?? ""),
              extensions: [...base, EditorState.readOnly.of(true), EditorView.editable.of(false), changedLines(sides.base && normalizeEol(sides.base), normalizeEol(doc ?? ""))],
            }),
          });
        const ours = side(oursHost, sides.ours);
        const theirs = side(theirsHost, sides.theirs);
        result = new EditorView({
          parent: resultHost,
          state: EditorState.create({
            doc: text,
            extensions: [
              ...base,
              history(),
              keymap.of([...defaultKeymap, ...historyKeymap]),
              conflictExtension(false),
              EditorView.updateListener.of((u) => u.docChanged && setRemaining(parseConflicts(u.state.doc.toString()).length)),
            ],
          }),
        });
        views = [ours, result, theirs];
        setRemaining(parseConflicts(text).length);
        nextConflict();
      } catch (e) {
        notifyError(String(e));
        close();
      }
    }),
  );

  /** Place le curseur sur le conflit suivant et aligne les panneaux latéraux. */
  function nextConflict() {
    if (!result) return;
    const cs = parseConflicts(result.state.doc.toString());
    if (!cs.length) return;
    const head = result.state.selection.main.head;
    const c = cs.find((x) => x.from > head) ?? cs[0];
    result.dispatch({ selection: { anchor: c.ours.from }, effects: EditorView.scrollIntoView(c.from, { y: "center" }) });
    result.focus();
    // Panneaux latéraux : même ligne, approximativement (le texte avant le conflit est commun).
    const line = result.state.doc.lineAt(c.from).number;
    for (const v of [views[0], views[2]]) {
      if (!v) continue;
      const l = v.state.doc.line(Math.min(line, v.state.doc.lines));
      v.dispatch({ effects: EditorView.scrollIntoView(l.from, { y: "center" }) });
    }
  }

  function acceptAll(how: "ours" | "theirs") {
    if (!result) return;
    const text = result.state.doc.toString();
    result.dispatch({ changes: { from: 0, to: text.length, insert: resolveAll(text, how) }, userEvent: "input.resolve" });
  }

  async function save() {
    const path = mergeTarget();
    const r = repo();
    if (!path || !result || !r) return;
    const text = result.state.doc.toString();
    try {
      const tab = tabPathOf(path);
      if (tabs.some((t) => t.path === tab)) {
        // Onglet ouvert : le résultat le remplace (annulable), puis il est enregistré.
        await openFile(tab);
        const v = primaryView();
        v?.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
        if (!(await saveDoc(tab))) return;
      } else {
        await fs.writeFile(path, eol === "\n" ? text : text.replace(/\n/g, eol));
        await reloadCleanTabs();
      }
      if (parseConflicts(text).length === 0) {
        await git.stage(r.root, [relativeTo(r.root, path)]);
        notifyInfo(`${baseName(path)} : conflit résolu et indexé.`);
      } else notifyInfo(`${baseName(path)} enregistré ; des conflits restent à résoudre.`);
      refreshGit();
      close();
    } catch (e) {
      notifyError(String(e));
    }
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && mergeTarget() && !e.defaultPrevented) {
      e.preventDefault();
      close();
    }
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  return (
    <div class="merge-editor" classList={{ hidden: !mergeTarget() }}>
      <Show when={mergeTarget()}>
        {(path) => (
          <header class="diff-header">
            <span class="diff-title" title={path()}>
              {baseName(path())} <span class="muted">Fusion · {remaining() ? `${remaining()} conflit${remaining() > 1 ? "s" : ""} restant${remaining() > 1 ? "s" : ""}` : "tous les conflits sont résolus"}</span>
            </span>
            <span class="spacer" />
            <button disabled={!remaining()} onClick={nextConflict} title="Conflit suivant">
              Conflit suivant
            </button>
            <button disabled={!remaining()} onClick={() => acceptAll("ours")}>
              Tout garder : nôtre
            </button>
            <button disabled={!remaining()} onClick={() => acceptAll("theirs")}>
              Tout garder : leur
            </button>
            <button class="primary" onClick={() => void save()} title="Enregistre le résultat ; sans conflit restant, le fichier est indexé (marqué résolu)">
              {remaining() ? "Enregistrer" : "Enregistrer et marquer résolu"}
            </button>
            <button title="Fermer (Échap)" onClick={close}>
              ×
            </button>
          </header>
        )}
      </Show>
      <div class="merge-columns">
        <section>
          <h4>Nôtre · {labels()[0]}</h4>
          <div class="merge-pane" ref={oursHost} />
        </section>
        <section class="merge-result">
          <h4>Résultat</h4>
          <div class="merge-pane" ref={resultHost} />
        </section>
        <section>
          <h4>Leur · {labels()[1]}</h4>
          <div class="merge-pane" ref={theirsHost} />
        </section>
      </div>
    </div>
  );
}
