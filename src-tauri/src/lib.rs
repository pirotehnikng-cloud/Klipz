#[cfg(target_os = "windows")]
mod border_win;
mod ffmpeg;
mod images;
mod recorder;
#[cfg(target_os = "windows")]
mod sys_audio_win;
mod utils;

use recorder::RecorderState;
use std::sync::{Arc, Mutex};
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::CommandChild;
use utils::TempTracker;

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
    let app = tauri::Builder::default()
        .manage(AppState::default())
        .manage(RecorderState::default())
        .manage(TempTracker::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            ffmpeg::probe_video,
            ffmpeg::compress_video,
            ffmpeg::cancel_compression,
            ffmpeg::detect_hw_encoder,
            ffmpeg::resolve_output_next_to_source,
            ffmpeg::extract_preview_frame,
            ffmpeg::extract_compare_frames,
            recorder::list_audio_devices,
            recorder::list_monitors,
            recorder::is_windows_platform,
            recorder::start_recording,
            recorder::stop_recording,
            recorder::open_region_selector,
            recorder::preview_region_border,
            recorder::clear_region_border,
            recorder::get_selector_init,
            images::probe_image,
            images::resolve_image_output_next_to_source,
            images::convert_image,
            utils::copy_file_to_clipboard
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let tracker = app_handle.state::<TempTracker>();
            tracker.cleanup_all();
        }
    });
}
