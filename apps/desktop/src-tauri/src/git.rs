use std::path::PathBuf;

use atlas_git::{PendingChanges, RepoStatus};

use crate::{CmdResult, blocking, err};

#[tauri::command]
pub async fn git_status(path: PathBuf) -> CmdResult<Option<RepoStatus>> {
    blocking(move || atlas_git::status(&path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_head_text(path: PathBuf) -> CmdResult<Option<String>> {
    blocking(move || atlas_git::head_text(&path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_stage(root: PathBuf, paths: Vec<String>) -> CmdResult<()> {
    blocking(move || atlas_git::stage(&root, &paths))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_unstage(root: PathBuf, paths: Vec<String>) -> CmdResult<()> {
    blocking(move || atlas_git::unstage(&root, &paths))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_discard(root: PathBuf, paths: Vec<String>) -> CmdResult<()> {
    blocking(move || atlas_git::discard(&root, &paths))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_commit(root: PathBuf, message: String, amend: bool) -> CmdResult<String> {
    blocking(move || atlas_git::commit(&root, &message, amend))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_sync(root: PathBuf, action: String) -> CmdResult<String> {
    blocking(move || atlas_git::sync(&root, &action))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_branches(root: PathBuf) -> CmdResult<Vec<String>> {
    blocking(move || atlas_git::branches(&root))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_switch(root: PathBuf, branch: String, create: bool) -> CmdResult<()> {
    blocking(move || atlas_git::switch(&root, &branch, create))
        .await?
        .map_err(err)
}

/// Changements qui seront validés, pour rédiger le message de commit.
#[tauri::command]
pub async fn git_pending(root: PathBuf) -> CmdResult<PendingChanges> {
    blocking(move || atlas_git::pending_changes(&root))
        .await?
        .map_err(err)
}

// ── Historique, blame, opérations, pull requests ─────────────────────────

use atlas_git::{blame::Blame, github::PrRevisions, log, ops};

/// Fichiers les plus souvent modifiés (500 derniers commits).
#[tauri::command]
pub async fn git_churn(root: PathBuf) -> CmdResult<Vec<log::Churn>> {
    blocking(move || log::churn(&root, 500, 15)).await
}

#[tauri::command]
pub async fn git_log(root: PathBuf, query: log::LogQuery) -> CmdResult<Vec<log::Commit>> {
    blocking(move || log::log(&root, &query))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_commit_detail(root: PathBuf, hash: String) -> CmdResult<log::CommitDetail> {
    blocking(move || log::commit_detail(&root, &hash))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_diff_files(
    root: PathBuf,
    from: String,
    to: String,
) -> CmdResult<Vec<log::ChangedFile>> {
    blocking(move || log::diff_files(&root, &from, &to))
        .await?
        .map_err(err)
}

/// Fichier à une révision (`rev` vide : l'index ; `:2` / `:3` : côtés d'un conflit).
#[tauri::command]
pub async fn git_show_text(root: PathBuf, rev: String, path: String) -> CmdResult<Option<String>> {
    blocking(move || log::show_text(&root, &rev, &path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_blame(root: PathBuf, path: String, contents: String) -> CmdResult<Blame> {
    blocking(move || atlas_git::blame::blame(&root, &path, &contents))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_stage_content(root: PathBuf, path: String, content: String) -> CmdResult<()> {
    blocking(move || ops::stage_content(&root, &path, &content))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_conflict_sides(root: PathBuf, path: String) -> CmdResult<ops::ConflictSides> {
    blocking(move || ops::conflict_sides(&root, &path))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_resolve_side(root: PathBuf, path: String, side: String) -> CmdResult<()> {
    blocking(move || ops::resolve_side(&root, &path, &side))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_operation(root: PathBuf, action: String) -> CmdResult<String> {
    blocking(move || match action.as_str() {
        "continue" => ops::continue_operation(&root),
        "abort" => ops::abort_operation(&root),
        _ => Err(atlas_git::GitError::Failed(format!(
            "action inconnue : {action}"
        ))),
    })
    .await?
    .map_err(err)
}

#[tauri::command]
pub async fn git_stashes(root: PathBuf) -> CmdResult<Vec<ops::Stash>> {
    blocking(move || ops::stashes(&root)).await?.map_err(err)
}

#[tauri::command]
pub async fn git_stash_push(root: PathBuf, message: String, untracked: bool) -> CmdResult<String> {
    blocking(move || ops::stash_push(&root, &message, untracked))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_stash_action(root: PathBuf, action: String, index: u32) -> CmdResult<String> {
    blocking(move || ops::stash_action(&root, &action, index))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_tags(root: PathBuf) -> CmdResult<Vec<String>> {
    blocking(move || ops::tags(&root)).await?.map_err(err)
}

#[tauri::command]
pub async fn git_tag_create(
    root: PathBuf,
    name: String,
    message: String,
    rev: String,
) -> CmdResult<String> {
    blocking(move || ops::tag_create(&root, &name, &message, &rev))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_tag_delete(root: PathBuf, name: String) -> CmdResult<String> {
    blocking(move || ops::tag_delete(&root, &name))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_push_tags(root: PathBuf) -> CmdResult<String> {
    blocking(move || ops::push_tags(&root)).await?.map_err(err)
}

/// Clone un dépôt dans `parent` ; renvoie le dossier créé.
#[tauri::command]
pub async fn git_clone(url: String, parent: PathBuf) -> CmdResult<PathBuf> {
    blocking(move || ops::clone(&url, &parent))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_remote_branches(root: PathBuf) -> CmdResult<Vec<String>> {
    blocking(move || ops::remote_branches(&root))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_branch_delete(root: PathBuf, name: String, force: bool) -> CmdResult<String> {
    blocking(move || ops::branch_delete(&root, &name, force))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn git_branch_at(root: PathBuf, name: String, rev: String) -> CmdResult<String> {
    blocking(move || ops::branch_at(&root, &name, &rev))
        .await?
        .map_err(err)
}

/// `merge`, `rebase`, `cherry-pick` ou `revert` d'une révision dans la branche actuelle.
#[tauri::command]
pub async fn git_integrate(root: PathBuf, action: String, rev: String) -> CmdResult<String> {
    blocking(move || ops::integrate(&root, &action, &rev))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn gh_pr_list(root: PathBuf, state: String) -> CmdResult<String> {
    blocking(move || atlas_git::github::pr_list(&root, &state))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn gh_pr_view(root: PathBuf, number: u32) -> CmdResult<String> {
    blocking(move || atlas_git::github::pr_view(&root, number))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn gh_pr_fetch(root: PathBuf, number: u32, base: String) -> CmdResult<PrRevisions> {
    blocking(move || atlas_git::github::pr_fetch(&root, number, &base))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn gh_pr_comment(root: PathBuf, number: u32, body: String) -> CmdResult<String> {
    blocking(move || atlas_git::github::pr_comment(&root, number, &body))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn gh_pr_review(
    root: PathBuf,
    number: u32,
    event: String,
    body: String,
) -> CmdResult<String> {
    blocking(move || atlas_git::github::pr_review(&root, number, &event, &body))
        .await?
        .map_err(err)
}

#[tauri::command]
pub async fn gh_pr_checkout(root: PathBuf, number: u32) -> CmdResult<String> {
    blocking(move || atlas_git::github::pr_checkout(&root, number))
        .await?
        .map_err(err)
}
