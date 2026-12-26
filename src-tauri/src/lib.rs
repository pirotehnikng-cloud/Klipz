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
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, RunEvent, State};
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

pub struct StartupFile(pub Mutex<Option<String>>);

#[tauri::command]
fn take_startup_file(state: State<'_, StartupFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut g| g.take())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_file = std::env::args()
        .nth(1)
        .filter(|arg| !arg.starts_with('-') && std::path::Path::new(arg).is_file());

    let app = tauri::Builder::default()
        .manage(AppState::default())
        .manage(RecorderState::default())
        .manage(TempTracker::default())
        .manage(StartupFile(Mutex::new(initial_file)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let show_item = MenuItem::with_id(app, "show", "Klipz", true, None::<&str>)?;
            let rec_item =
                MenuItem::with_id(app, "record", "Record / Stop (Ctrl+Shift+R)", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &rec_item, &quit_item])?;

            let mut builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Klipz")
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    "record" => {
                        let _ = app_handle.emit("tray-toggle-record", ());
                    }
                    "quit" => {
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                builder = builder.icon(icon.clone());
            }

            let _ = builder.build(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_startup_file,
            ffmpeg::probe_video,
            ffmpeg::compress_video,
            ffmpeg::cancel_compression,
            ffmpeg::detect_hw_encoder,
            ffmpeg::resolve_output_next_to_source,
            ffmpeg::extract_preview_frame,
            ffmpeg::extract_compare_frames,
            ffmpeg::inspect_metadata,
            ffmpeg::merge_videos,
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
            images::save_temp_png,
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
