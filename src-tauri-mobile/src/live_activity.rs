use std::{
    ffi::{c_char, CString},
    sync::OnceLock,
};

type ActivityHandler = extern "C" fn(*const c_char);
static HANDLER: OnceLock<ActivityHandler> = OnceLock::new();

// Registered by the native host before Tauri starts. No Swift symbols are required
// when Cargo builds a standalone library or checks a non-iOS target.
#[no_mangle]
pub extern "C" fn fc_register_activity_handler(handler: ActivityHandler) {
    let _ = HANDLER.set(handler);
}

#[tauri::command]
pub fn update_live_activity(payload: String) {
    if let Some(handler) = HANDLER.get() {
        if let Ok(c_payload) = CString::new(payload) {
            handler(c_payload.as_ptr());
        }
    }
}
