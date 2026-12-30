use std::sync::OnceLock;

type ActivityHandler = extern "C" fn(i32, i32, i32, i64);
static HANDLER: OnceLock<ActivityHandler> = OnceLock::new();

// Registered by the native host before Tauri starts. No Swift symbols are required
// when Cargo builds a standalone library or checks a non-iOS target.
#[no_mangle]
pub extern "C" fn fc_register_activity_handler(handler: ActivityHandler) {
    let _ = HANDLER.set(handler);
}

#[tauri::command]
pub fn update_live_activity(phase: i32, agent: i32, count: i32, started: i64) {
    if let Some(handler) = HANDLER.get() {
        handler(phase, agent, count, started);
    }
}
