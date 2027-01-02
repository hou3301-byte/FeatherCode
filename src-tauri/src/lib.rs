mod launch;
mod jobs;
mod worktrees;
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
use crate::commands::{AppState, HtmlPreviewStore};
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

    let html_previews = Arc::new(HtmlPreviewStore::new());
    let html_previews_proto = html_previews.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .register_uri_scheme_protocol("fcpreview", move |_ctx, request| {
            let raw_path = request.uri().path().trim_start_matches('/');
            let id = raw_path.strip_suffix(".html").unwrap_or(raw_path);
            let body = html_previews_proto.get(id);
            match body {
                Some(bytes) => tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", "text/html; charset=utf-8")
                    .header("X-Content-Type-Options", "nosniff")
                    .header("Cache-Control", "no-store")
                    .header(
                        "Content-Security-Policy",
                        "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob: https: http:; font-src data: blob: https: http:; media-src data: blob:; connect-src 'none'; form-action 'none';",
                    )
                    .body(bytes)
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .body(Vec::new())
                            .expect("fallback response")
                    }),
                None => tauri::http::Response::builder()
                    .status(404)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .body("预览已过期，请重新打开该 HTML 文件".as_bytes().to_vec())
                    .expect("404 response"),
            }
        })
        .setup(move |app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("获取应用数据目录失败：{}", e))?;
            let db_path = data_dir.join("feathercode.db");
            let store = Arc::new(LocalStore::open(&db_path)?);
            let diagnostics = Arc::new(DiagnosticsStore::new());
            diagnostics.info("app", None, "FeatherCode 后端初始化完成（零遥测模式）");
            let manager = Arc::new(EnvironmentManager::new(diagnostics.clone(), store.clone()));
            manager.spawn_queue_dispatcher();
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

            tauri::async_runtime::spawn(jobs::run(store.clone(),manager.clone()));
            #[cfg(target_os = "macos")]
            {
                use tauri::{tray::{TrayIconBuilder,TrayIconEvent,MouseButtonState},Emitter};
                if TrayIconBuilder::with_id("tasks")
                    .icon(app.default_window_icon().unwrap().clone())
                    .tooltip("FeatherCode 任务中心")
                    .on_tray_icon_event(|tray, event| {
                        if matches!(event, TrayIconEvent::Click {button_state:MouseButtonState::Up,..}) {
                            if let Some(window)=tray.app_handle().get_webview_window("main"){
                                let _=window.show();
                                let _=window.unminimize();
                                let _=window.set_focus();
                                let _=window.emit("open-task-center",());
                            }
                        }
                    }).build(app).is_err(){
                    diagnostics.warn("tray",None,"无法创建任务中心菜单栏入口");
                }
            }
            app.manage(commands::web_handoff::Sessions::default());
            app.manage(AppState {
                store,
                manager,
                terminals,
                companion,
                diagnostics,
                html_previews,
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    // macOS 模式 A：点击左上角红叉隐藏窗口到后台保活（手机远控与任务保持在线），
                    // 点击 Dock 图标自动重新呼出；按 ⌘Q 才彻底退出并释放连接。
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            jobs::schedules,
            commands::workflow::workflow_output,
            commands::web_handoff::web_handoff,
            commands::web_handoff::reveal_web_extension,
            commands::web_handoff::cancel_web_handoff,
            worktrees::worktree,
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
            commands::move_thread_project,
            commands::start_thread,
            commands::resume_thread,
            commands::fork_thread,
            commands::rename_thread,
            commands::title::summarize_title,
            commands::archive_thread,
            commands::compact_thread,
            commands::start_turn,
            commands::steer_turn,
            commands::list_queued_messages,
            commands::enqueue_turn_message,
            commands::remove_queued_message,
            commands::send_queued_message_now,
            commands::interrupt_turn,
            commands::respond_approval,
            commands::workspace_read_dir,
            commands::workspace_read_file,
            commands::tail_task_log,
            commands::inspect_subagent,
            commands::register_html_preview,
            commands::read_local_image_attachment,
            commands::open_file_in_system,
            commands::reveal_in_finder,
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
        .build(tauri::generate_context!())
        .expect("构建 FeatherCode 应用失败")
        .run(|app_handle, event| match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } => {
                if !has_visible_windows {
                    if let Some(win) = app_handle.get_webview_window("main") {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
            }
            tauri::RunEvent::Exit => {
                let state = app_handle.state::<AppState>();
                state.terminals.close_all();
                let companion = state.companion.clone();
                let manager = state.manager.clone();
                tauri::async_runtime::block_on(async move {
                    companion.shutdown().await;
                    manager.disconnect_all().await;
                });
            }
            _ => {}
        });
}
