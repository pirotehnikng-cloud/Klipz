use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CaptureRegion {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RecordingOptions {
    pub fps: u32,
    pub region: Option<CaptureRegion>,
    pub audio_device: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct AudioDevice {
    pub id: String,
    pub label: String,
}

pub struct RecorderState {
    pub child: Arc<Mutex<Option<CommandChild>>>,
    pub output_path: Arc<Mutex<Option<PathBuf>>>,
    pub done_tx: Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>>,
    pub done_rx: Arc<Mutex<Option<tokio::sync::oneshot::Receiver<Result<(), String>>>>>,
}

impl Default for RecorderState {
    fn default() -> Self {
        Self {
            child: Arc::new(Mutex::new(None)),
            output_path: Arc::new(Mutex::new(None)),
            done_tx: Arc::new(Mutex::new(None)),
            done_rx: Arc::new(Mutex::new(None)),
        }
    }
}

fn ensure_even(n: u32) -> u32 {
    if n < 2 {
        2
    } else if n % 2 == 1 {
        n - 1
    } else {
        n
    }
}

#[tauri::command]
pub async fn list_audio_devices(app: AppHandle) -> Result<Vec<AudioDevice>, String> {
    let mut devices = Vec::new();

    #[cfg(target_os = "windows")]
    {
        let output = app
            .shell()
            .sidecar("ffmpeg")
            .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
            .args([
                "-nostdin",
                "-hide_banner",
                "-list_devices",
                "true",
                "-f",
                "dshow",
                "-i",
                "dummy",
            ])
            .output()
            .await
            .map_err(|e| format!("Failed to query audio devices: {e}"))?;

        let stderr = String::from_utf8_lossy(&output.stderr);
        for line in stderr.lines() {
            if line.contains("(audio)") {
                if let Some(start) = line.find('"') {
                    if let Some(end) = line[start + 1..].find('"') {
                        let name = line[start + 1..start + 1 + end].to_string();
                        if !name.is_empty() && !devices.iter().any(|d: &AudioDevice| d.id == name) {
                            devices.push(AudioDevice {
                                id: name.clone(),
                                label: name,
                            });
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let output = app
            .shell()
            .sidecar("ffmpeg")
            .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
            .args([
                "-nostdin",
                "-hide_banner",
                "-list_devices",
                "true",
                "-f",
                "avfoundation",
                "-i",
                "",
            ])
            .output()
            .await
            .map_err(|e| format!("Failed to query audio devices: {e}"))?;

        let stderr = String::from_utf8_lossy(&output.stderr);
        let mut in_audio = false;
        for line in stderr.lines() {
            if line.contains("AVFoundation audio devices:") {
                in_audio = true;
                continue;
            }
            if in_audio && line.contains("[AVFoundation") {
                if let Some(bracket_start) = line.rfind('[') {
                    if let Some(bracket_end) = line[bracket_start..].find(']') {
                        let idx_str = line[bracket_start + 1..bracket_start + bracket_end].trim();
                        let label = line[bracket_start + bracket_end + 1..].trim().to_string();
                        if !idx_str.is_empty() && idx_str.chars().all(|c| c.is_ascii_digit()) {
                            devices.push(AudioDevice {
                                id: idx_str.to_string(),
                                label: if label.is_empty() {
                                    format!("Audio {idx_str}")
                                } else {
                                    label
                                },
                            });
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let _ = app;
        devices.push(AudioDevice {
            id: "default".to_string(),
            label: "Default (PulseAudio / PipeWire)".to_string(),
        });
    }

    Ok(devices)
}

#[tauri::command]
pub async fn start_recording(
    app: AppHandle,
    state: State<'_, RecorderState>,
    options: RecordingOptions,
) -> Result<String, String> {
    {
        let guard = state.child.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Err("Recording is already in progress".to_string());
        }
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let out_path = std::env::temp_dir().join(format!("klipz_rec_{stamp}.mp4"));
    let out_str = out_path.to_string_lossy().to_string();
    let fps = options.fps.clamp(10, 60);
    let fps_str = fps.to_string();

    let mut args: Vec<String> = vec!["-y".into()];

    #[cfg(target_os = "windows")]
    {
        args.extend(["-f".into(), "gdigrab".into(), "-framerate".into(), fps_str]);
        if let Some(ref reg) = options.region {
            let w = ensure_even(reg.width);
            let h = ensure_even(reg.height);
            args.extend([
                "-offset_x".into(),
                reg.x.max(0).to_string(),
                "-offset_y".into(),
                reg.y.max(0).to_string(),
                "-video_size".into(),
                format!("{w}x{h}"),
            ]);
        }
        args.extend(["-i".into(), "desktop".into()]);

        if let Some(ref dev) = options.audio_device {
            if !dev.trim().is_empty() {
                args.extend([
                    "-f".into(),
                    "dshow".into(),
                    "-i".into(),
                    format!("audio={dev}"),
                ]);
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let audio_idx = options
            .audio_device
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("none");
        args.extend([
            "-f".into(),
            "avfoundation".into(),
            "-framerate".into(),
            fps_str,
            "-capture_cursor".into(),
            "1".into(),
            "-i".into(),
            format!("1:{audio_idx}"),
        ]);
        if let Some(ref reg) = options.region {
            let w = ensure_even(reg.width);
            let h = ensure_even(reg.height);
            args.extend([
                "-vf".into(),
                format!("crop={w}:{h}:{}:{}", reg.x.max(0), reg.y.max(0)),
            ]);
        }
    }

    #[cfg(target_os = "linux")]
    {
        let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":0.0".to_string());
        args.extend(["-f".into(), "x11grab".into(), "-framerate".into(), fps_str]);
        if let Some(ref reg) = options.region {
            let w = ensure_even(reg.width);
            let h = ensure_even(reg.height);
            args.extend([
                "-video_size".into(),
                format!("{w}x{h}"),
                "-i".into(),
                format!("{display}+{},{}", reg.x.max(0), reg.y.max(0)),
            ]);
        } else {
            args.extend(["-i".into(), display]);
        }
        if let Some(ref dev) = options.audio_device {
            if !dev.trim().is_empty() {
                args.extend(["-f".into(), "pulse".into(), "-i".into(), dev.clone()]);
            }
        }
    }

    // Ensure even dimensions for libx264 on full-screen captures as well
    #[cfg(not(target_os = "macos"))]
    {
        args.extend(["-vf".into(), "scale=trunc(iw/2)*2:trunc(ih/2)*2".into()]);
    }

    args.extend([
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "ultrafast".into(),
        "-crf".into(),
        "23".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
    ]);

    if options
        .audio_device
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
    {
        args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "128k".into()]);
    }

    args.extend(["-movflags".into(), "+faststart".into(), out_str.clone()]);

    let (mut rx, child) = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
        .args(args)
        .spawn()
        .map_err(|e| format!("Failed to start screen recording: {e}"))?;

    let (tx, done_rx) = tokio::sync::oneshot::channel::<Result<(), String>>();

    {
        let mut child_guard = state.child.lock().map_err(|e| e.to_string())?;
        *child_guard = Some(child);
        let mut path_guard = state.output_path.lock().map_err(|e| e.to_string())?;
        *path_guard = Some(out_path.clone());
        let mut tx_guard = state.done_tx.lock().map_err(|e| e.to_string())?;
        *tx_guard = Some(tx);
        let mut rx_guard = state.done_rx.lock().map_err(|e| e.to_string())?;
        *rx_guard = Some(done_rx);
    }

    let child_arc = state.child.clone();
    let tx_arc = state.done_tx.clone();
    let app_clone = app.clone();

    if let Some(ref reg) = options.region {
        open_region_border_window(&app, reg);
    }

    tauri::async_runtime::spawn(async move {
        let mut stderr_tail = String::new();
        let mut exit_code: Option<i32> = None;

        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stderr(bytes) => {
                    let text = String::from_utf8_lossy(&bytes);
                    stderr_tail.push_str(&text);
                    if stderr_tail.len() > 2000 {
                        let split_at = stderr_tail.len() - 1500;
                        stderr_tail = stderr_tail.split_off(split_at);
                    }
                }
                CommandEvent::Terminated(payload) => {
                    exit_code = payload.code;
                    break;
                }
                _ => {}
            }
        }

        if let Ok(mut g) = child_arc.lock() {
            *g = None;
        }

        let result = if exit_code == Some(0) || exit_code.is_none() {
            Ok(())
        } else {
            Err(format!(
                "Recording ffmpeg exited with code {:?}: {}",
                exit_code,
                stderr_tail.trim()
            ))
        };

        if let Ok(mut tx_guard) = tx_arc.lock() {
            if let Some(sender) = tx_guard.take() {
                let _ = sender.send(result.clone());
            }
        }

        if let Err(err_msg) = result {
            close_region_border_window(&app_clone);
            let _ = app_clone.emit("recording-error", err_msg);
        }
    });

    Ok(out_str)
}

const BORDER_LABELS: [&str; 4] = [
    "region-border-top",
    "region-border-bottom",
    "region-border-left",
    "region-border-right",
];

fn spawn_border_bar(app: &AppHandle, label: &str, x: f64, y: f64, w: f64, h: f64) {
    if let Some(existing) = app.get_webview_window(label) {
        let _ = existing.close();
    }
    if let Ok(win) = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App("index.html?overlay=border".into()),
    )
    .title("Klipz Region Border")
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .background_color(tauri::window::Color(239, 68, 68, 255))
    .position(x.max(0.0), y.max(0.0))
    .inner_size(w.max(2.0), h.max(2.0))
    .build()
    {
        let _ = win.set_ignore_cursor_events(true);
    }
}

fn open_region_border_window(app: &AppHandle, reg: &CaptureRegion) {
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);

    let t = 4.0;
    let x = reg.x as f64 / scale;
    let y = reg.y as f64 / scale;
    let w = reg.width as f64 / scale;
    let h = reg.height as f64 / scale;

    spawn_border_bar(app, "region-border-top", x - t, y - t, w + t * 2.0, t);
    spawn_border_bar(app, "region-border-bottom", x - t, y + h, w + t * 2.0, t);
    spawn_border_bar(app, "region-border-left", x - t, y, t, h);
    spawn_border_bar(app, "region-border-right", x + w, y, t, h);
}

fn close_region_border_window(app: &AppHandle) {
    for label in BORDER_LABELS {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.close();
        }
    }
}

#[tauri::command]
pub async fn stop_recording(
    app: AppHandle,
    state: State<'_, RecorderState>,
) -> Result<String, String> {
    let maybe_child = {
        let mut guard = state.child.lock().map_err(|e| e.to_string())?;
        guard.take()
    };

    let output_path = {
        let guard = state.output_path.lock().map_err(|e| e.to_string())?;
        guard
            .clone()
            .ok_or_else(|| "No active recording output path".to_string())?
    };

    if let Some(mut child) = maybe_child {
        let _ = child.write(b"q\n");

        let maybe_rx = {
            let mut rx_guard = state.done_rx.lock().map_err(|e| e.to_string())?;
            rx_guard.take()
        };

        if let Some(rx) = maybe_rx {
            let wait_res = tokio::time::timeout(std::time::Duration::from_secs(6), rx).await;
            if wait_res.is_err() {
                let _ = child.kill();
            }
        } else {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
    }

    close_region_border_window(&app);

    if !output_path.exists() {
        return Err("Recording file was not created".to_string());
    }

    Ok(output_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn open_region_selector(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("region-selector") {
        let _ = existing.set_focus();
        return Ok(());
    }

    let monitor = app
        .primary_monitor()
        .map_err(|e| format!("Failed to get primary monitor: {e}"))?;

    let (width, height, x, y) = if let Some(m) = monitor {
        let scale = m.scale_factor();
        let size = m.size();
        let pos = m.position();
        (
            size.width as f64 / scale,
            size.height as f64 / scale,
            pos.x as f64 / scale,
            pos.y as f64 / scale,
        )
    } else {
        (1920.0, 1080.0, 0.0, 0.0)
    };

    WebviewWindowBuilder::new(
        &app,
        "region-selector",
        WebviewUrl::App("index.html?overlay=region".into()),
    )
    .title("Klipz Region Selector")
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .position(x, y)
    .inner_size(width, height)
    .build()
    .map_err(|e| format!("Failed to open region selector: {e}"))?;

    Ok(())
}
