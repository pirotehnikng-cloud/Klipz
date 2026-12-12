mod ffmpeg;

use std::sync::{Arc, Mutex};
use tauri_plugin_shell::process::CommandChild;

pub struct AppState {
    pub active_child: Arc<Mutex<Option<CommandChild>>>,
    pub cancelled: Arc<Mutex<bool>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            active_child: Arc::new(Mutex::new(None)),
            cancelled: Arc::new(Mutex::new(false)),
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            ffmpeg::probe_video,
            ffmpeg::compress_video,
            ffmpeg::cancel_compression,
            ffmpeg::detect_hw_encoder,
            ffmpeg::resolve_output_next_to_source,
            ffmpeg::extract_preview_frame
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
