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
import { cleanCommitMessage, commitPrompt } from "../lib/aiLogic";
import { AssistPool } from "../lib/assist";
import { git, type GitFile } from "../lib/ipc";
import { notifyError, notifyInfo } from "../lib/notify";
import { settings } from "../lib/settings";
import { askClaude } from "../lib/ui";
import { baseName, parentOf } from "../lib/paths";
import { openFile, workspace } from "../lib/workspace";
import { openMenu } from "./ContextMenu";
import { setDiffTarget, showGitDiff } from "./DiffView";
import { setMergeTarget } from "../lib/conflicts";
import { openGitLog } from "../lib/gitLog";
import {
  abortOperation,
  continueOperation,
  createTag,
  deleteBranch,
  deleteTag,
  mergeBranch,
  OPERATION_LABELS,
  pickStash,
  pushTags,
  rebaseBranch,
  stashApply,
  stashDrop,
  stashes,
  stashPush,
} from "../lib/gitOps";
import { age, stashLabel } from "../lib/gitLogic";
import { openPullRequests } from "../lib/pullRequests";
import { ScanSearch, Sparkles } from "./Icons";
import { branchMenu } from "./StatusBar";

/** Rédaction des messages de commit : processus ponctuel, gardé pour les commits suivants. */
const writerPool = new AssistPool("write", 6);

export function SourceControl() {
  const [message, setMessage] = createSignal("");
  const staged = () => repo()?.files.filter(isStaged) ?? [];
  const conflicts = () => repo()?.files.filter((f) => f.conflict) ?? [];
  const changes = () => repo()?.files.filter((f) => isChanged(f) && !f.conflict) ?? [];

  const moreMenu = (e: MouseEvent) =>
    openMenu(e, [
      { label: "Historique des commits", run: () => openGitLog() },
      { label: "Pull requests GitHub", run: () => openPullRequests() },
      "separator",
      { label: "Remiser les modifications", run: () => void stashPush(false), disabled: !repo()?.files.length },
      { label: "Remiser, fichiers non suivis compris", run: () => void stashPush(true), disabled: !repo()?.files.length },
      { label: "Appliquer une remise…", run: () => pickStash("apply"), disabled: !stashes().length },
      { label: "Appliquer et supprimer une remise…", run: () => pickStash("pop"), disabled: !stashes().length },
      { label: "Supprimer une remise…", run: () => pickStash("drop"), disabled: !stashes().length },
      "separator",
      { label: "Fusionner une branche…", run: () => void mergeBranch() },
      { label: "Rebaser sur une branche…", run: () => void rebaseBranch() },
      { label: "Supprimer une branche…", run: () => void deleteBranch() },
      "separator",
      { label: "Créer une étiquette…", run: () => void createTag() },
      { label: "Supprimer une étiquette…", run: () => void deleteTag() },
      { label: "Publier les étiquettes", run: () => void pushTags() },
    ]);

  const doCommit = async () => {
    if (message().trim() && (await commit(message()))) setMessage("");
  };

  // Message rédigé par Claude, affiché au fil de l'écriture ; un second clic l'arrête.
  const [writing, setWriting] = createSignal<(() => void) | null>(null);
  const writeMessage = async () => {
    const stopWriting = writing();
    if (stopWriting) return stopWriting();
    const root = repo()?.root;
    if (!root) return;
    try {
      const pending = await git.pending(root);
      if (!pending.diff.trim() && !pending.untracked.length) return notifyInfo("Aucune modification à décrire.");
      const job = writerPool.run({ cwd: root, model: settings["claude.completionModel"] }, commitPrompt(pending), (text) =>
        setMessage(cleanCommitMessage(text)),
      );
      setWriting(() => job.cancel);
      const raw = await job.promise;
      if (raw !== null) setMessage(cleanCommitMessage(raw));
    } catch (e) {
      notifyError(`Message de commit impossible : ${e instanceof Error ? e.message : e}`);
    } finally {
      setWriting(null);
    }
  };

  // Revue avant commit dans le panneau Claude : le diff est joint par la mention @changements.
  const review = () =>
    askClaude(
      "Relis @changements avant le commit. Signale les bugs, oublis, problèmes de sécurité et incohérences, " +
        "du plus grave au moins grave, avec fichier et ligne. Ne modifie aucun fichier.",
      true,
    );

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
              <button disabled={!!gitBusy()} title="Plus d'actions : historique, remises, branches, étiquettes, pull requests" onClick={moreMenu}>
                …
              </button>
            </header>
            <Show when={r().operation}>
              {(op) => (
                <div class="scm-operation">
                  <span>
                    {OPERATION_LABELS[op()] ?? op()} en cours
                    {conflicts().length ? ` · ${conflicts().length} conflit${conflicts().length > 1 ? "s" : ""}` : " · prêt à poursuivre"}
                  </span>
                  <span class="spacer" />
                  <button class="primary" disabled={!!gitBusy() || conflicts().length > 0} title="Les conflits résolus doivent être indexés" onClick={() => void continueOperation()}>
                    Continuer
                  </button>
                  <button disabled={!!gitBusy()} onClick={() => void abortOperation()}>
                    Abandonner
                  </button>
                </div>
              )}
            </Show>
            <div class="scm-message-box">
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
              <div class="scm-ai">
                <button
                  class="icon"
                  classList={{ busy: !!writing() }}
                  disabled={r().files.length === 0}
                  title={writing() ? "Arrêter la rédaction" : "Rédiger le message de commit avec Claude"}
                  onClick={() => void writeMessage()}
                >
                  <Sparkles size={13} />
                </button>
                <button
                  class="icon"
                  disabled={r().files.length === 0}
                  title="Revue par Claude des modifications avant le commit (dans le panneau Claude)"
                  onClick={review}
                >
                  <ScanSearch size={13} />
                </button>
              </div>
            </div>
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
            <Group title="Conflits de fusion" files={conflicts()} />
            <Group title="Indexées" files={staged()} staged />
            <Group title="Modifications" files={changes()} />
            <Show when={r().files.length === 0}>
              <p class="empty">Aucune modification.</p>
            </Show>
            <Show when={stashes().length}>
              <div class="scm-group">
                <span>Remises</span>
                <span class="spacer" />
                <span class="count">{stashes().length}</span>
              </div>
              <For each={stashes()}>
                {(st) => (
                  <div
                    class="scm-file"
                    title={`stash@{${st.index}} · ${age(st.time)}`}
                    onClick={() => void stashApply(st.index, false)}
                    onContextMenu={(e) =>
                      openMenu(e, [
                        { label: "Appliquer", run: () => void stashApply(st.index, false) },
                        { label: "Appliquer et supprimer", run: () => void stashApply(st.index, true) },
                        { label: "Supprimer", run: () => void stashDrop(st.index) },
                      ])
                    }
                  >
                    <span class="scm-name">{stashLabel(st.message)}</span>
                    <span class="scm-dir">{age(st.time)}</span>
                    <span class="scm-actions">
                      <button
                        title="Appliquer et supprimer (pop)"
                        onClick={(e) => {
                          e.stopPropagation();
                          void stashApply(st.index, true);
                        }}
                      >
                        ⤒
                      </button>
                      <button
                        title="Supprimer"
                        onClick={(e) => {
                          e.stopPropagation();
                          void stashDrop(st.index);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  </div>
                )}
              </For>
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
        <Show when={!props.staged && props.files.some((f) => !f.conflict)}>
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
              onClick={() => {
                const path = absPath(f.path);
                if (f.conflict) return setMergeTarget(path);
                if (props.staged) return setDiffTarget({ kind: "unstage", path });
                if (letter === "U" || letter === "A") return void openFile(path);
                if (letter === "D") return showGitDiff(path);
                setDiffTarget({ kind: "stage", path });
              }}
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
