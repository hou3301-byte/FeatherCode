#[cfg(target_os = "ios")]
mod live_activity;
#[cfg(target_os = "ios")]
mod push;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());

    #[cfg(target_os = "ios")]
    let builder = builder.invoke_handler(tauri::generate_handler![live_activity::update_live_activity,push::push_control]);

    builder
        .run(tauri::generate_context!())
        .expect("启动 FeatherCode 移动客户端失败");
}
