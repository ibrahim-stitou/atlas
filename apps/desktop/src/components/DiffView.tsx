// Diff côte à côte, par-dessus l'éditeur :
// - « head » : version HEAD (gauche) et fichier sur disque (droite), en lecture seule ;
// - « proposed » : écriture que Claude demande l'autorisation de faire (disque ↔ proposition) ;
// - « claude » : fichier d'avant Claude ↔ fichier actuel, chaque bloc pouvant être annulé ;
// - « history » : version de l'historique local ↔ texte actuel (onglet ou disque), restaurable ;
// - « revs » : deux révisions Git d'un fichier (commit, pull request) ;
// - « stage » : index ↔ arbre de travail, chaque bloc pouvant être indexé seul ;
// - « unstage » : HEAD ↔ index, chaque bloc pouvant être désindexé seul.
import { MergeView } from "@codemirror/merge";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView, highlightActiveLine, lineNumbers } from "@codemirror/view";
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { decide, keepChange, originalOf, permissions, proposal, revertChange } from "../lib/claude";
import { refreshGit, repo } from "../lib/git";
import { fs, git, localHistory } from "../lib/ipc";
import { loadLanguage } from "../lib/languages";
import { baseName, norm, relativeTo } from "../lib/paths";
import { settings } from "../lib/settings";
import { detectEol, normalizeEol } from "../lib/text";
import { activeTheme, editorTheme } from "../lib/theme";
import { fileText, openFile, primaryView, reloadCleanTabs, setError, tabs } from "../lib/workspace";

export type DiffSpec =
  | { kind: "head"; path: string }
  | { kind: "claude"; path: string }
  | { kind: "proposed"; path: string; request: string }
  | { kind: "history"; path: string; id: string; label: string }
  | { kind: "revs"; path: string; rel: string; oldRel?: string; a: string | null; b: string | null; label: string }
  | { kind: "stage"; path: string }
  | { kind: "unstage"; path: string }
  /** Deux fichiers quelconques : `left` à gauche, `path` à droite. */
  | { kind: "files"; path: string; left: string }
  /** Presse-papiers à gauche, fichier à droite. */
  | { kind: "clipboard"; path: string; text: string };

/** Diff affiché, ou null. */
export const [diffTarget, setDiffTarget] = createSignal<DiffSpec | null>(null);

/** Diff HEAD ↔ disque d'un fichier (contrôle de code source). */
export const showGitDiff = (path: string) => setDiffTarget({ kind: "head", path });

const LABELS = {
  head: "HEAD ↔ arbre de travail",
  proposed: "Modification proposée par Claude",
  claude: "Avant Claude ↔ maintenant",
  history: "Historique local",
  revs: "",
  stage: "Index ↔ arbre de travail",
  unstage: "HEAD ↔ index",
  files: "",
  clipboard: "Presse-papiers ↔ fichier",
};

/** Ouvre le fichier et remplace son contenu par `text`, en une modification annulable. */
async function restoreText(path: string, text: string) {
  await openFile(path);
  const v = primaryView();
  if (!v) return;
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, userEvent: "input.restore", scrollIntoView: true });
}

/** Thème des deux côtés, reconfiguré au changement de thème. */
const themeSlot = new Compartment();

export function DiffView() {
  let host!: HTMLDivElement;
  let view: MergeView | undefined;
  let writeTimer = 0;
  const [stats, setStats] = createSignal("");

  const destroy = () => {
    clearTimeout(writeTimer);
    view?.destroy();
    view = undefined;
  };
  onCleanup(destroy);

  const close = () => setDiffTarget(null);

  /** Textes de gauche et de droite selon la source, ou null s'il n'y a plus rien à montrer. */
  async function sides(spec: DiffSpec): Promise<{ a: string | null; b: string; raw?: string } | null> {
    if (spec.kind === "head") {
      const [head, current] = await Promise.all([git.headText(spec.path).catch(() => null), fs.readFile(spec.path).catch(() => "")]);
      return { a: head, b: current };
    }
    if (spec.kind === "history") {
      const [old, current] = await Promise.all([localHistory.read(spec.path, spec.id), fileText(spec.path).catch(() => "")]);
      return { a: old, b: current };
    }
    if (spec.kind === "revs") {
      const root = repo()?.root ?? "";
      const read = (rev: string | null, rel: string) => (rev === null ? Promise.resolve(null) : git.showText(root, rev, rel).catch(() => null));
      const [a, b] = await Promise.all([read(spec.a, spec.oldRel ?? spec.rel), read(spec.b, spec.rel)]);
      return { a, b: b ?? "" };
    }
    if (spec.kind === "stage" || spec.kind === "unstage") {
      const root = repo()?.root ?? "";
      const rel = relativeTo(root, spec.path);
      const index = await git.showText(root, "", rel).catch(() => null);
      if (spec.kind === "stage") return { a: index, b: await fs.readFile(spec.path).catch(() => ""), raw: index ?? "" };
      const head = await git.showText(root, "HEAD", rel).catch(() => null);
      return { a: head, b: index ?? "", raw: index ?? "" };
    }
    if (spec.kind === "files") {
      const [a, b] = await Promise.all([fileText(spec.left).catch(() => ""), fileText(spec.path).catch(() => "")]);
      return { a, b };
    }
    if (spec.kind === "clipboard") return { a: spec.text, b: await fileText(spec.path).catch(() => "") };
    if (spec.kind === "proposed") {
      const p = await proposal(spec.request);
      return p && { a: p.before, b: p.after };
    }
    const original = originalOf(spec.path);
    if (original === undefined) return null;
    const raw = await fs.readFile(spec.path).catch(() => "");
    return { a: original, b: raw, raw };
  }

  /** Après l'annulation d'un bloc : réécrit le fichier, avec ses fins de ligne. */
  function scheduleWrite(path: string, eol: string) {
    clearTimeout(writeTimer);
    writeTimer = window.setTimeout(async () => {
      if (!view) return;
      const text = view.b.state.doc.toString();
      try {
        await fs.writeFile(path, eol === "\n" ? text : text.replace(/\n/g, eol));
        if (text === view.a.state.doc.toString()) keepChange(path); // tout est revenu à l'origine
        await reloadCleanTabs();
      } catch (e) {
        setError(String(e));
      }
    }, 150);
  }

  /** Indexation partielle : le côté « index » modifié par un bloc est écrit dans l'index. */
  function scheduleStage(path: string, side: "a" | "b", eol: string) {
    clearTimeout(writeTimer);
    writeTimer = window.setTimeout(async () => {
      const r = repo();
      if (!view || !r) return;
      const text = view[side].state.doc.toString();
      try {
        await git.stageContent(r.root, relativeTo(r.root, path), eol === "\n" ? text : text.replace(/\n/g, eol));
        refreshGit();
        updateStats();
      } catch (e) {
        setError(String(e));
      }
    }, 150);
  }

  function updateStats() {
    const spec = diffTarget();
    if (!view || !spec) return;
    const n = view.chunks.length;
    const blocks = `${n} bloc${n > 1 ? "s" : ""} modifié${n > 1 ? "s" : ""}`;
    if (spec.kind === "stage") return setStats(n ? `${blocks} non indexé${n > 1 ? "s" : ""} · « Indexer » sur un bloc` : "tout est indexé");
    if (spec.kind === "unstage") return setStats(n ? `${blocks} indexé${n > 1 ? "s" : ""} · « Désindexer » sur un bloc` : "rien d'indexé");
  }

  // Thème changé (ou essayé) pendant que la comparaison est affichée.
  createEffect(
    on(
      activeTheme,
      () => {
        if (!view) return;
        for (const side of [view.a, view.b]) side.dispatch({ effects: themeSlot.reconfigure(editorTheme()) });
      },
      { defer: true },
    ),
  );

  createEffect(
    on(diffTarget, async (spec) => {
      destroy();
      setStats("");
      if (!spec) return;
      try {
        const [texts, lang] = await Promise.all([sides(spec), loadLanguage(spec.path)]);
        if (diffTarget() !== spec) return;
        if (!texts) return close();
        const base: Extension[] = [
          lineNumbers(),
          highlightActiveLine(),
          themeSlot.of(editorTheme()),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.theme({ "&": { fontSize: `${settings["editor.fontSize"]}px` } }),
          lang ?? [],
        ];
        const reviewing = spec.kind === "claude";
        // Un onglet non enregistré serait écrasé : pas d'annulation par bloc dans ce cas.
        const dirty = reviewing && tabs.some((t) => t.dirty && norm(t.path) === norm(spec.path));
        const eol = detectEol(texts.raw ?? "");
        const b: Extension[] = reviewing
          ? [...base, EditorView.updateListener.of((u) => u.docChanged && scheduleWrite(spec.path, eol))]
          : spec.kind === "unstage"
            ? [...base, EditorView.updateListener.of((u) => u.docChanged && scheduleStage(spec.path, "b", eol))]
            : base;
        const a: Extension[] =
          spec.kind === "stage" ? [...base, EditorView.updateListener.of((u) => u.docChanged && scheduleStage(spec.path, "a", eol))] : base;
        const button = (label: string) => () =>
          Object.assign(document.createElement("button"), { className: "cm-stage-chunk", textContent: label, title: label });
        view = new MergeView({
          a: { doc: normalizeEol(texts.a ?? ""), extensions: a },
          b: { doc: normalizeEol(texts.b), extensions: b },
          parent: host,
          gutter: true,
          highlightChanges: true,
          collapseUnchanged: { margin: 3, minSize: 8 },
          ...(reviewing && !dirty ? { revertControls: "a-to-b" as const } : {}),
          ...(spec.kind === "stage" ? { revertControls: "b-to-a" as const, renderRevertControl: button("Indexer") } : {}),
          ...(spec.kind === "unstage" ? { revertControls: "a-to-b" as const, renderRevertControl: button("Désindexer") } : {}),
        });
        if (spec.kind === "stage" || spec.kind === "unstage") return updateStats();
        const n = view.chunks.length;
        const blocks = `${n} bloc${n > 1 ? "s" : ""} modifié${n > 1 ? "s" : ""}`;
        if (spec.kind === "history") return setStats(`version ${spec.label} ↔ maintenant · ${n ? blocks : "identique"}`);
        if (spec.kind === "files") return setStats(`${baseName(spec.left)} ↔ ${baseName(spec.path)} · ${n ? blocks : "identiques"}`);
        if (spec.kind === "clipboard") return setStats(n ? blocks : "identiques");
        if (spec.kind === "revs") return setStats(`${spec.label} · ${texts.a === null ? "ajouté" : spec.b === null ? "supprimé" : blocks}`);
        setStats(texts.a === null ? "nouveau fichier" : dirty ? `${blocks} · enregistrez l'onglet pour annuler par bloc` : blocks);
      } catch (e) {
        setError(String(e));
        close();
      }
    }),
  );

  // Demande annulée par Claude (ou traitée ailleurs) : l'aperçu n'a plus d'objet.
  createEffect(() => {
    const spec = diffTarget();
    if (spec?.kind === "proposed" && !permissions.some((p) => p.id === spec.request)) close();
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && diffTarget() && !e.defaultPrevented) {
      e.preventDefault();
      close();
    }
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  const requestOf = () => {
    const spec = diffTarget();
    return spec?.kind === "proposed" ? spec.request : null;
  };

  return (
    <div class="diff-view" classList={{ hidden: !diffTarget() }}>
      <Show when={diffTarget()}>
        {(spec) => (
          <header class="diff-header">
            <span class="diff-title" title={spec().path}>
              {baseName(spec().path)} <span class="muted">{[LABELS[spec().kind], stats()].filter(Boolean).join(" · ")}</span>
            </span>
            <span class="spacer" />
            <Show when={requestOf()}>
              {(id) => (
                <>
                  <button class="primary" onClick={() => void decide(id(), "allow")}>
                    Autoriser
                  </button>
                  <button onClick={() => void decide(id(), "deny")}>Refuser</button>
                </>
              )}
            </Show>
            <Show when={spec().kind === "history"}>
              <button
                class="primary"
                title="Remplace le contenu de l'onglet par cette version (Ctrl+Z pour revenir) ; enregistrez ensuite"
                onClick={() => {
                  if (!view) return;
                  const old = view.a.state.doc.toString();
                  const path = spec().path;
                  close();
                  void restoreText(path, old);
                }}
              >
                Restaurer cette version
              </button>
            </Show>
            <Show when={spec().kind === "claude"}>
              <button
                title="Garder les modifications de Claude et les retirer de la revue"
                onClick={() => {
                  keepChange(spec().path);
                  close();
                }}
              >
                Garder
              </button>
              <button
                title="Rétablir le fichier tel qu'il était avant Claude"
                onClick={() => {
                  const path = spec().path;
                  close();
                  void revertChange(path).catch((e) => setError(String(e)));
                }}
              >
                Tout annuler
              </button>
            </Show>
            <button
              onClick={() => {
                const p = spec().path;
                close();
                void openFile(p);
              }}
            >
              Ouvrir le fichier
            </button>
            <button title="Fermer (Échap)" onClick={close}>
              ×
            </button>
          </header>
        )}
      </Show>
      <div class="diff-body" ref={host} />
    </div>
  );
}
