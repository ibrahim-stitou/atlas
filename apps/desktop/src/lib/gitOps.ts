// Opérations Git avancées : remises, étiquettes, branches, fusion, rebase, opération interrompue.
import { ask } from "@tauri-apps/plugin-dialog";
import { createRoot, createSignal, createEffect, on } from "solid-js";
import { gitBusy, refreshGit, repo, setGitBusy, switchBranch } from "./git";
import { stashLabel } from "./gitLogic";
import { git, type Stash } from "./ipc";
import { notifyError, notifyInfo, notifyWarning } from "./notify";
import { openPick, promptText, showSidebar } from "./ui";
import { reloadCleanTabs } from "./workspace";

/** Remises du dépôt, rechargées avec le statut. */
export const [stashes, setStashes] = createSignal<Stash[]>([]);

createRoot(() => {
  createEffect(
    on(repo, (r) => {
      if (!r) return setStashes([]);
      git.stashes(r.root).then(setStashes, () => setStashes([]));
    }),
  );
});

export const OPERATION_LABELS: Record<string, string> = {
  merge: "Fusion",
  rebase: "Rebase",
  "cherry-pick": "Cherry-pick",
  revert: "Annulation de commit",
};

/** Exécute une opération ; des conflits ne sont pas une erreur mais une étape à suivre. */
async function run(label: string, fn: (root: string) => Promise<string | void>, done?: string): Promise<boolean> {
  const r = repo();
  if (!r || gitBusy()) return false;
  setGitBusy(label);
  try {
    await fn(r.root);
    if (done) notifyInfo(done);
    return true;
  } catch (e) {
    const msg = String(e);
    if (/CONFLICT|conflict|could not apply|Merge conflict/i.test(msg)) {
      notifyWarning("Conflits à résoudre : ouvrez les fichiers marqués « ! » dans le contrôle de code source.", [
        { label: "Voir", run: () => showSidebar("git") },
      ]);
    } else notifyError(msg);
    return false;
  } finally {
    setGitBusy(null);
    refreshGit();
    await reloadCleanTabs();
  }
}

const rootOf = () => repo()?.root ?? "";

// ── Remises ──────────────────────────────────────────────────────────────

export async function stashPush(untracked = false) {
  const message = await promptText(untracked ? "Message de la remise (fichiers non suivis compris)" : "Message de la remise (facultatif)");
  if (message === null) return;
  await run("Remise…", (root) => git.stashPush(root, message, untracked), "Modifications remisées.");
}

export const stashApply = (index: number, pop: boolean) =>
  run(pop ? "Application et suppression de la remise…" : "Application de la remise…", (root) => git.stashAction(root, pop ? "pop" : "apply", index));

export async function stashDrop(index: number) {
  const s = stashes().find((x) => x.index === index);
  const ok = await ask(`Supprimer la remise « ${s ? stashLabel(s.message) : `stash@{${index}}`} » ? Elle sera perdue.`, {
    title: "Supprimer la remise",
    kind: "warning",
    okLabel: "Supprimer",
    cancelLabel: "Garder",
  });
  if (ok) await run("Suppression de la remise…", (root) => git.stashAction(root, "drop", index));
}

/** Choix d'une remise dans la palette. */
export function pickStash(action: "apply" | "pop" | "drop") {
  const list = stashes();
  if (!list.length) return void notifyInfo("Aucune remise.");
  openPick({
    placeholder: action === "drop" ? "Remise à supprimer" : action === "pop" ? "Remise à appliquer puis supprimer" : "Remise à appliquer",
    items: list.map((s) => ({ id: String(s.index), label: stashLabel(s.message), detail: `stash@{${s.index}}` })),
    onAccept: (id) => void (action === "drop" ? stashDrop(Number(id)) : stashApply(Number(id), action === "pop")),
  });
}

// ── Étiquettes ───────────────────────────────────────────────────────────

export async function createTag(rev = "") {
  const name = await promptText(rev ? `Nom de l'étiquette sur ${rev.slice(0, 7)}` : "Nom de l'étiquette (sur HEAD)");
  if (!name?.trim()) return;
  const message = await promptText("Message (facultatif : étiquette annotée)");
  if (message === null) return;
  await run("Étiquette…", (root) => git.tagCreate(root, name.trim(), message, rev), `Étiquette « ${name.trim()} » créée.`);
}

export async function deleteTag() {
  const tags = await git.tags(rootOf()).catch(() => []);
  if (!tags.length) return void notifyInfo("Aucune étiquette.");
  openPick({
    placeholder: "Étiquette à supprimer (localement)",
    items: tags.map((t) => ({ id: t, label: t })),
    onAccept: (t) => void run("Suppression…", (root) => git.tagDelete(root, t), `Étiquette « ${t} » supprimée.`),
  });
}

export const pushTags = () => run("Publication des étiquettes…", (root) => git.pushTags(root), "Étiquettes publiées.");

// ── Branches ─────────────────────────────────────────────────────────────

export async function createBranchAt(rev: string) {
  const name = await promptText(`Nom de la nouvelle branche sur ${rev.slice(0, 7)}`);
  if (name?.trim()) await run("Création de la branche…", (root) => git.branchAt(root, name.trim(), rev));
}

export async function deleteBranch() {
  const r = repo();
  if (!r) return;
  const names = (await git.branches(r.root).catch(() => [])).filter((b) => b !== r.branch);
  if (!names.length) return void notifyInfo("Aucune autre branche locale.");
  openPick({
    placeholder: "Branche à supprimer",
    items: names.map((b) => ({ id: b, label: b })),
    onAccept: async (b) => {
      const ok = await run("Suppression de la branche…", (root) => git.branchDelete(root, b), `Branche « ${b} » supprimée.`);
      if (ok) return;
      // Non fusionnée : confirmation pour forcer.
      const force = await ask(`La branche « ${b} » n'est pas entièrement fusionnée. La supprimer quand même ? Ses commits non fusionnés seront perdus.`, {
        title: "Supprimer la branche",
        kind: "warning",
        okLabel: "Supprimer",
        cancelLabel: "Garder",
      });
      if (force) await run("Suppression de la branche…", (root) => git.branchDelete(root, b, true), `Branche « ${b} » supprimée.`);
    },
  });
}

/** Branches locales et distantes, sauf la branche actuelle. */
async function otherBranches(): Promise<string[]> {
  const r = repo();
  if (!r) return [];
  const [local, remote] = await Promise.all([git.branches(r.root).catch(() => []), git.remoteBranches(r.root).catch(() => [])]);
  return [...local.filter((b) => b !== r.branch), ...remote];
}

export async function mergeBranch() {
  const names = await otherBranches();
  if (!names.length) return void notifyInfo("Aucune autre branche.");
  openPick({
    placeholder: `Fusionner dans « ${repo()?.branch ?? "HEAD"} » la branche…`,
    items: names.map((b) => ({ id: b, label: b })),
    onAccept: (b) => void run("Fusion…", (root) => git.integrate(root, "merge", b), `« ${b} » fusionnée.`),
  });
}

export async function rebaseBranch() {
  const names = await otherBranches();
  if (!names.length) return void notifyInfo("Aucune autre branche.");
  openPick({
    placeholder: `Rebaser « ${repo()?.branch ?? "HEAD"} » sur…`,
    items: names.map((b) => ({ id: b, label: b })),
    onAccept: (b) => void run("Rebase…", (root) => git.integrate(root, "rebase", b), `Branche rebasée sur « ${b} ».`),
  });
}

export const cherryPick = (hash: string) => run("Cherry-pick…", (root) => git.integrate(root, "cherry-pick", hash), "Commit appliqué.");

export async function revertCommit(hash: string, subject: string) {
  const ok = await ask(`Créer un commit qui annule « ${subject} » ?`, { title: "Annuler un commit", okLabel: "Annuler le commit", cancelLabel: "Retour" });
  if (ok) await run("Annulation du commit…", (root) => git.integrate(root, "revert", hash), "Commit d'annulation créé.");
}

export const checkoutBranch = (name: string) => switchBranch(name);

// ── Opération interrompue ────────────────────────────────────────────────

export const continueOperation = () => run("Poursuite…", (root) => git.operation(root, "continue"), "Opération terminée.");

export async function abortOperation() {
  const op = repo()?.operation;
  if (!op) return;
  const ok = await ask(`Abandonner : ${OPERATION_LABELS[op] ?? op} ? Le dépôt revient à l'état d'avant.`, {
    title: "Abandonner",
    kind: "warning",
    okLabel: "Abandonner",
    cancelLabel: "Continuer à résoudre",
  });
  if (ok) await run("Abandon…", (root) => git.operation(root, "abort"), "Opération abandonnée.");
}
