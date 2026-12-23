use tauri::Manager;
mod claude;
mod claude_plugin;
mod dap;
mod ext_host;
mod ext_index;
mod extensions;
mod fs;
mod git;
mod lsp;
mod spell;
mod spring;
mod system;
mod terminal;
mod updates;
mod viewer;

pub(crate) type CmdResult<T> = Result<T, String>;

pub(crate) fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Exécute un travail bloquant (disque, recherche) hors du thread de l'interface.
pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> T + Send + 'static,
) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Fenêtre principale, décrite dans `tauri.conf.json` (`"create": false`) et créée ici pour
/// pouvoir ajouter des arguments à WebView2.
fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .expect("fenêtre « main » absente de tauri.conf.json");
    #[allow(unused_mut)]
    let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?;
    // Tests de bout en bout (build de développement, Windows) : `ATLAS_CDP_PORT` ouvre le protocole
    // de débogage de Chrome. La variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ne suffit pas : les
    // WebView2 récents lui préfèrent les arguments passés par Tauri. On reprend donc ceux par défaut
    // de Tauri et on ajoute le port.
    #[cfg(all(windows, debug_assertions))]
    if let Some(port) = std::env::var("ATLAS_CDP_PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
    {
        builder = builder.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
        ));
    }
    // Barre de titre d'Atlas (menus) sous Windows : fenêtre sans cadre dès sa création, pour
    // éviter l'apparition puis la disparition du cadre natif.
    #[cfg(windows)]
    {
        let style = fs::user_settings_file()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|t| title_bar_style(&t));
        if style.as_deref() != Some("native") {
            builder = builder.decorations(false);
        }
    }
    builder.build()?;
    Ok(())
}

/// Valeur de `window.titleBarStyle` dans les paramètres (JSON avec commentaires), sans tout analyser.
#[cfg_attr(not(windows), allow(dead_code))]
fn title_bar_style(settings: &str) -> Option<String> {
    const KEY: &str = "\"window.titleBarStyle\"";
    settings
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .find_map(|l| {
            let rest = &l[l.find(KEY)? + KEY.len()..];
            let rest = rest
                .trim_start()
                .strip_prefix(':')?
                .trim_start()
                .strip_prefix('"')?;
            Some(rest[..rest.find('"')?].to_string())
        })
}

pub fn run() {
    system::mark_start();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .manage(ext_host::Panels::default())
        .register_uri_scheme_protocol("atlas-panel", |ctx, request| {
            ext_host::panel_protocol(ctx.app_handle(), &request)
        })
        // Fichiers de la visionneuse (images, PDF, médias) : lus hors du fil de l'interface.
        .manage(viewer::Viewers::default())
        .register_asynchronous_uri_scheme_protocol("atlas-file", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(viewer::file_protocol(&app, &request)));
        })
        .manage(claude::ClaudeState::default())
        .manage(claude::AssistState::default())
        .manage(fs::WatchState::default())
        .manage(terminal::Terminals::default())
        .manage(lsp::LspServers::default())
        .manage(dap::DapSessions::default())
        .manage(ext_host::ExtHost::default())
        .manage(system::Probe::default())
        .invoke_handler(tauri::generate_handler![
            fs::list_dir,
            fs::read_file,
            fs::junit_reports,
            fs::write_file,
            fs::is_readonly,
            fs::set_readonly,
            fs::project_stats,
            updates::check_preview_update,
            git::git_churn,
            fs::list_files,
            fs::search_text,
            fs::replace_in_files,
            fs::watch_workspace,
            fs::create_file,
            fs::create_dir,
            fs::rename_path,
            fs::move_path,
            fs::trash_path,
            fs::reveal_path,
            fs::open_external,
            fs::settings_path,
            fs::history_save,
            fs::history_list,
            fs::history_read,
            git::git_status,
            git::git_head_text,
            git::git_stage,
            git::git_unstage,
            git::git_discard,
            git::git_commit,
            git::git_pending,
            git::git_sync,
            git::git_branches,
            git::git_switch,
            git::git_log,
            git::git_commit_detail,
            git::git_diff_files,
            git::git_show_text,
            git::git_blame,
            git::git_stage_content,
            git::git_conflict_sides,
            git::git_resolve_side,
            git::git_operation,
            git::git_stashes,
            git::git_stash_push,
            git::git_stash_action,
            git::git_tags,
            git::git_tag_create,
            git::git_tag_delete,
            git::git_push_tags,
            git::git_clone,
            git::git_remote_branches,
            git::git_branch_delete,
            git::git_branch_at,
            git::git_integrate,
            git::gh_pr_list,
            git::gh_pr_view,
            git::gh_pr_fetch,
            git::gh_pr_comment,
            git::gh_pr_review,
            git::gh_pr_checkout,
            lsp::lsp_find,
            lsp::lsp_install_plan,
            lsp::lsp_install,
            lsp::lsp_tsserver,
            lsp::lsp_typescript_native,
            lsp::lsp_jdtls_launch,
            lsp::lsp_sqls_path,
            lsp::java_debug_bundle,
            lsp::jdt_source_path,
            spring::spring_metadata,
            spring::spring_create,
            spring::spring_properties,
            extensions::extensions_list,
            extensions::extension_install,
            claude_plugin::extension_claude_plugin,
            extensions::extension_uninstall,
            extensions::extension_open_vsx_info,
            viewer::viewer_open,
            viewer::viewer_system_open,
            extensions::extension_open_vsx_details,
            extensions::extension_readme,
            extensions::extension_install_open_vsx,
            ext_index::extension_index,
            ext_index::extension_install_index,
            ext_index::extension_index_details,
            ext_index::extension_index_image,
            ext_index::markdown_image,
            extensions::extension_open_vsx_search,
            ext_host::extension_run_command,
            ext_host::extension_activate,
            ext_host::extension_diagnose,
            ext_host::extension_call,
            ext_host::extension_host_reply,
            ext_host::extension_host_unload,
            ext_host::extension_host_profile,
            lsp::java_debug_install,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
            lsp::lsp_stop_all,
            dap::dap_start,
            dap::dap_send,
            dap::dap_stop,
            dap::dap_stop_all,
            terminal::term_spawn,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_kill,
            terminal::term_profiles,
            system::memory_usage,
            system::listening_ports,
            system::process_started,
            spell::spell_check,
            spell::spell_suggest,
            claude::claude_sessions,
            claude::claude_start,
            claude::claude_send,
            claude::claude_transcript,
            claude::claude_transcript_path,
            claude::claude_control,
            claude::claude_stop,
            claude::claude_auth_status,
            claude::claude_auth_configure,
            claude::claude_binary,
            claude::claude_auth_logout,
            claude::claude_auth_test,
            claude::claude_mcp_add,
            claude::claude_mcp_remove,
            claude::claude_secret_set,
            claude::claude_secret_clear,
            claude::claude_secret_has,
            claude::assist_start,
            claude::assist_send,
            claude::assist_interrupt,
            claude::assist_stop,
            claude::assist_reset,
        ])
        .setup(|app| {
            fs::migrate_from_lumen();
            create_main_window(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("échec du démarrage d'Atlas")
        .run(|app, event| {
            // Sous Windows, les processus enfants survivent au parent : on arrête les serveurs de langage.
            if let tauri::RunEvent::Exit = event {
                app.state::<lsp::LspServers>().stop_all();
                app.state::<dap::DapSessions>().stop_all();
                app.state::<ext_host::ExtHost>().stop();
                app.state::<claude::AssistState>().stop_all();
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn lit_le_style_de_barre_de_titre() {
        let s = "{
  // \"window.titleBarStyle\": \"custom\",
  \"window.titleBarStyle\" : \"native\",
}";
        assert_eq!(super::title_bar_style(s).as_deref(), Some("native"));
        assert_eq!(super::title_bar_style("{}"), None);
    }
}
