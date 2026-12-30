pub mod codex;
pub mod commands;
pub mod companion;
pub mod diagnostics;
pub mod git;
pub mod protocol;
pub mod security;
pub mod ssh;
pub mod storage;
pub mod terminal;
pub mod transport;
pub mod workspace;

use crate::codex::EnvironmentManager;
use crate::commands::AppState;
use crate::companion::CompanionGateway;
use crate::diagnostics::DiagnosticsStore;
use crate::storage::LocalStore;
use crate::terminal::TerminalManager;
use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("获取应用数据目录失败：{}", e))?;
            let db_path = data_dir.join("feathercode.db");
            let store = Arc::new(LocalStore::open(&db_path)?);
            let diagnostics = Arc::new(DiagnosticsStore::new());
            diagnostics.info("app", None, "FeatherCode 后端初始化完成（零遥测模式）");
            let manager = Arc::new(EnvironmentManager::new(diagnostics.clone()));
            let terminals = Arc::new(TerminalManager::new());
            let companion = CompanionGateway::new(
                store.clone(),
                manager.clone(),
                diagnostics.clone(),
            );
            let companion_boot = companion.clone();
            tauri::async_runtime::spawn(async move {
                companion_boot.auto_start_if_enabled().await;
            });

            app.manage(AppState {
                store,
                manager,
                terminals,
                companion,
                diagnostics,
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if window.label() == "main" {
                    let state = window.state::<AppState>();
                    let manager = state.manager.clone();
                    let terminals = state.terminals.clone();
                    let companion = state.companion.clone();
                    terminals.close_all();
                    tauri::async_runtime::spawn(async move {
                        companion.shutdown().await;
                        manager.disconnect_all().await;
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::register_event_channel,
            commands::list_ssh_hosts,
            commands::list_env_profiles,
            commands::save_env_profile,
            commands::delete_env_profile,
            commands::probe_env_profile,
            commands::connect_env,
            commands::disconnect_env,
            commands::get_env_snapshot,
            commands::refresh_rate_limits,
            commands::list_models,
            commands::list_mcp_servers,
            commands::list_skills,
            commands::read_codex_config,
            commands::list_threads,
            commands::read_thread,
            commands::start_thread,
            commands::resume_thread,
            commands::fork_thread,
            commands::rename_thread,
            commands::archive_thread,
            commands::compact_thread,
            commands::start_turn,
            commands::steer_turn,
            commands::interrupt_turn,
            commands::respond_approval,
            commands::workspace_read_dir,
            commands::workspace_read_file,
            commands::open_file_in_system,
            commands::workspace_fuzzy_search,
            commands::git_inspect_workspace,
            commands::git_file_diff,
            commands::terminal_exec_command,
            commands::list_projects,
            commands::save_project,
            commands::delete_project,
            commands::list_thread_meta,
            commands::save_thread_meta,
            commands::get_preference,
            commands::set_preference,
            commands::list_diagnostics,
            commands::clear_diagnostics,
            commands::export_markdown_file,
            commands::pty_spawn,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_close,
            commands::open_external_terminal,
            commands::companion_get_status,
            commands::companion_update_config,
            commands::companion_rotate_token,
            commands::companion_revoke_sessions,
            commands::companion_rotate_relay,
        ])
        .run(tauri::generate_context!())
        .expect("启动 FeatherCode 应用失败");
}
