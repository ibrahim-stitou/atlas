import { createSignal, For, Show } from "solid-js";
import {
  absPath,
  commit,
  discard,
  gitBusy,
  isChanged,
  isStaged,
  letterOf,
  refreshGit,
  repo,
  stage,
  sync,
  unstage,
} from "../lib/git";
import type { GitFile } from "../lib/ipc";
import { baseName, parentOf } from "../lib/paths";
import { openFile, workspace } from "../lib/workspace";
import { openMenu } from "./ContextMenu";
import { setDiffTarget } from "./DiffView";
import { branchMenu } from "./StatusBar";

export function SourceControl() {
  const [message, setMessage] = createSignal("");
  const staged = () => repo()?.files.filter(isStaged) ?? [];
  const changes = () => repo()?.files.filter(isChanged) ?? [];

  const doCommit = async () => {
    if (message().trim() && (await commit(message()))) setMessage("");
  };

  return (
    <div class="scm">
      <Show
        when={repo()}
        fallback={<p class="empty">{workspace() ? "Ce dossier n'est pas dans un dépôt Git." : "Aucun dossier ouvert."}</p>}
      >
        {(r) => (
          <>
            <header class="scm-header">
              <button class="scm-branch" title="Changer de branche" onClick={(e) => void branchMenu(e)}>
                ⎇ {r().branch ?? "HEAD détachée"}
              </button>
              <span class="spacer" />
              <button disabled={!!gitBusy()} title="Récupérer (pull --ff-only)" onClick={() => void sync("pull")}>
                ↓{r().behind || ""}
              </button>
              <button disabled={!!gitBusy()} title={r().upstream ? "Publier (push)" : "Publier la branche sur origin"} onClick={() => void sync("push")}>
                ↑{r().ahead || ""}
              </button>
              <button disabled={!!gitBusy()} title="Actualiser" onClick={refreshGit}>
                ⟳
              </button>
            </header>
            <textarea
              class="scm-message"
              rows={3}
              placeholder={`Message de commit (Ctrl+Entrée) sur « ${r().branch ?? "HEAD"} »`}
              value={message()}
              onInput={(e) => setMessage(e.currentTarget.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void doCommit();
                }
              }}
            />
            <button
              class="primary scm-commit"
              disabled={!message().trim() || !!gitBusy() || r().files.length === 0}
              onClick={doCommit}
              onContextMenu={(e) =>
                openMenu(e, [{ label: "Modifier le dernier commit (amend)", run: () => void commit(message() || "", true).then((ok) => ok && setMessage("")), disabled: !message().trim() }])
              }
            >
              {gitBusy() ?? (staged().length ? `Valider ${staged().length} fichier(s)` : "Tout indexer et valider")}
            </button>
            <Group title="Indexées" files={staged()} staged />
            <Group title="Modifications" files={changes()} />
            <Show when={r().files.length === 0}>
              <p class="empty">Aucune modification.</p>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

function Group(props: { title: string; files: GitFile[]; staged?: boolean }) {
  const paths = () => props.files.map((f) => f.path);
  return (
    <Show when={props.files.length}>
      <div class="scm-group">
        <span>{props.title}</span>
        <span class="spacer" />
        <Show when={!props.staged}>
          <button title="Tout annuler" onClick={() => void discard(props.files.filter((f) => !f.conflict))}>
            ↶
          </button>
        </Show>
        <button
          title={props.staged ? "Tout désindexer" : "Tout indexer"}
          onClick={() => void (props.staged ? unstage(paths()) : stage(paths()))}
        >
          {props.staged ? "−" : "+"}
        </button>
        <span class="count">{props.files.length}</span>
      </div>
      <For each={props.files}>
        {(f) => {
          const letter = letterOf(f, props.staged);
          const deleted = letter === "D";
          return (
            <div
              class="scm-file"
              classList={{ deleted }}
              title={f.from ? `${f.from} → ${f.path}` : f.path}
              onClick={() => (letter === "U" || letter === "A" ? void openFile(absPath(f.path)) : setDiffTarget(absPath(f.path)))}
              onDblClick={() => !deleted && void openFile(absPath(f.path))}
            >
              <span class="scm-name">{baseName(f.path)}</span>
              <span class="scm-dir">{f.path.includes("/") ? parentOf(f.path) : ""}</span>
              <span class="scm-actions">
                <Show when={!props.staged && !f.conflict}>
                  <button
                    title="Annuler les modifications"
                    onClick={(e) => {
                      e.stopPropagation();
                      void discard([f]);
                    }}
                  >
                    ↶
                  </button>
                </Show>
                <button
                  title={props.staged ? "Désindexer" : "Indexer"}
                  onClick={(e) => {
                    e.stopPropagation();
                    void (props.staged ? unstage([f.path]) : stage([f.path]));
                  }}
                >
                  {props.staged ? "−" : "+"}
                </button>
              </span>
              <span class={`git-letter git-${letter === "!" ? "conflict" : letter}`}>{letter}</span>
            </div>
          );
        }}
      </For>
    </Show>
  );
}
