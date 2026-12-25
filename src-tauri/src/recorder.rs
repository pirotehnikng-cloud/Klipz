use crate::utils::TempTracker;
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
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RecordingOptions {
    pub fps: u32,
    pub region: Option<CaptureRegion>,
    pub monitor: Option<MonitorInfo>,
    pub audio_device: Option<String>,
    #[serde(default)]
    pub system_audio: bool,
    #[serde(default)]
    pub minimize_on_record: bool,
}

#[derive(Debug, Serialize, Clone)]
pub struct AudioDevice {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SelectorInitData {
    pub bg_path: Option<String>,
    pub region: Option<CaptureRegion>,
    pub monitor_x: i32,
    pub monitor_y: i32,
    pub monitor_w: u32,
    pub monitor_h: u32,
}

pub struct RecorderState {
    pub child: Arc<Mutex<Option<CommandChild>>>,
    pub output_path: Arc<Mutex<Option<PathBuf>>>,
    pub done_tx: Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>>,
    pub done_rx: Arc<Mutex<Option<tokio::sync::oneshot::Receiver<Result<(), String>>>>>,
    pub border_thread_id: Arc<Mutex<Option<u32>>>,
    pub selector_bg: Arc<Mutex<Option<String>>>,
    pub pending_region: Arc<Mutex<Option<CaptureRegion>>>,
    pub selector_monitor: Arc<Mutex<Option<MonitorInfo>>>,
    pub has_mic_audio: Arc<Mutex<bool>>,
    #[cfg(target_os = "windows")]
    pub sys_audio: Arc<Mutex<Option<crate::sys_audio_win::SysAudioCapture>>>,
}

impl Default for RecorderState {
    fn default() -> Self {
        Self {
            child: Arc::new(Mutex::new(None)),
            output_path: Arc::new(Mutex::new(None)),
            done_tx: Arc::new(Mutex::new(None)),
            done_rx: Arc::new(Mutex::new(None)),
            border_thread_id: Arc::new(Mutex::new(None)),
            selector_bg: Arc::new(Mutex::new(None)),
            pending_region: Arc::new(Mutex::new(None)),
            selector_monitor: Arc::new(Mutex::new(None)),
            has_mic_audio: Arc::new(Mutex::new(false)),
            #[cfg(target_os = "windows")]
            sys_audio: Arc::new(Mutex::new(None)),
        }
    }
}

fn show_region_border(thread_id_slot: Arc<Mutex<Option<u32>>>, reg: CaptureRegion) {
    #[cfg(target_os = "windows")]
    crate::border_win::show_border(thread_id_slot, reg);
    #[cfg(not(target_os = "windows"))]
    let _ = (thread_id_slot, reg);
}

fn hide_region_border(thread_id_slot: &Arc<Mutex<Option<u32>>>) {
    #[cfg(target_os = "windows")]
    crate::border_win::hide_border(thread_id_slot);
    #[cfg(not(target_os = "windows"))]
    let _ = thread_id_slot;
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
pub fn is_windows_platform() -> bool {
    cfg!(target_os = "windows")
}

#[tauri::command]
pub async fn start_recording(
    app: AppHandle,
    state: State<'_, RecorderState>,
    tracker: State<'_, TempTracker>,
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
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out_path = std::env::temp_dir().join(format!("klipz_rec_{stamp}.mp4"));
    tracker.track(out_path.clone());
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
                reg.x.to_string(),
                "-offset_y".into(),
                reg.y.to_string(),
                "-video_size".into(),
                format!("{w}x{h}"),
            ]);
        } else if let Some(ref mon) = options.monitor {
            let w = ensure_even(mon.width);
            let h = ensure_even(mon.height);
            args.extend([
                "-offset_x".into(),
                mon.x.to_string(),
                "-offset_y".into(),
                mon.y.to_string(),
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

    let has_mic = options
        .audio_device
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);

    if has_mic {
        args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "128k".into()]);
    }

    args.extend(["-movflags".into(), "+faststart".into(), out_str.clone()]);

    if options.minimize_on_record {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.minimize();
        }
    }

    #[cfg(target_os = "windows")]
    if options.system_audio {
        let wav_path = std::env::temp_dir().join(format!("klipz_sys_audio_{stamp}.wav"));
        tracker.track(wav_path.clone());
        match crate::sys_audio_win::SysAudioCapture::start(wav_path) {
            Ok(cap) => {
                if let Ok(mut sa) = state.sys_audio.lock() {
                    *sa = Some(cap);
                }
            }
            Err(e) => {
                eprintln!("System audio capture unavailable: {e}");
            }
        }
    }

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
        let mut mic_guard = state.has_mic_audio.lock().map_err(|e| e.to_string())?;
        *mic_guard = has_mic;
        let mut tx_guard = state.done_tx.lock().map_err(|e| e.to_string())?;
        *tx_guard = Some(tx);
        let mut rx_guard = state.done_rx.lock().map_err(|e| e.to_string())?;
        *rx_guard = Some(done_rx);
    }

    let child_arc = state.child.clone();
    let tx_arc = state.done_tx.clone();
    let border_arc = state.border_thread_id.clone();
    let app_clone = app.clone();

    if let Some(ref reg) = options.region {
        show_region_border(border_arc.clone(), reg.clone());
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
            hide_region_border(&border_arc);
            let _ = app_clone.emit("recording-error", err_msg);
        }
    });

    Ok(out_str)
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

    let has_mic = state.has_mic_audio.lock().map(|g| *g).unwrap_or(false);

    #[cfg(target_os = "windows")]
    let sys_wav_path = {
        let cap = state.sys_audio.lock().ok().and_then(|mut g| g.take());
        cap.map(|c| c.stop())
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

    hide_region_border(&state.border_thread_id);

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.set_focus();
    }

    if !output_path.exists() {
        return Err("Recording file was not created".to_string());
    }

    #[cfg(target_os = "windows")]
    if let Some(wav_path) = sys_wav_path {
        if wav_path.exists() && std::fs::metadata(&wav_path).map(|m| m.len()).unwrap_or(0) > 44 {
            let merged_path = output_path.with_extension("merged.mp4");
            let vid_str = output_path.to_string_lossy().to_string();
            let wav_str = wav_path.to_string_lossy().to_string();
            let merged_str = merged_path.to_string_lossy().to_string();

            let mux_args: Vec<String> = if has_mic {
                vec![
                    "-nostdin".into(),
                    "-y".into(),
                    "-i".into(),
                    vid_str.clone(),
                    "-i".into(),
                    wav_str.clone(),
                    "-filter_complex".into(),
                    "[0:a][1:a]amix=inputs=2:duration=shortest[aout]".into(),
                    "-map".into(),
                    "0:v".into(),
                    "-map".into(),
                    "[aout]".into(),
                    "-c:v".into(),
                    "copy".into(),
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    "160k".into(),
                    "-movflags".into(),
                    "+faststart".into(),
                    merged_str.clone(),
                ]
            } else {
                vec![
                    "-nostdin".into(),
                    "-y".into(),
                    "-i".into(),
                    vid_str.clone(),
                    "-i".into(),
                    wav_str.clone(),
                    "-map".into(),
                    "0:v".into(),
                    "-map".into(),
                    "1:a".into(),
                    "-c:v".into(),
                    "copy".into(),
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    "160k".into(),
                    "-shortest".into(),
                    "-movflags".into(),
                    "+faststart".into(),
                    merged_str.clone(),
                ]
            };

            if let Ok(cmd) = app.shell().sidecar("ffmpeg") {
                if let Ok(out) = cmd.args(mux_args).output().await {
                    if out.status.success() && merged_path.exists() {
                        let _ = std::fs::remove_file(&output_path);
                        let _ = std::fs::rename(&merged_path, &output_path);
                    }
                }
            }
        }
        let _ = std::fs::remove_file(&wav_path);
    }

    #[cfg(not(target_os = "windows"))]
    let _ = has_mic;

    Ok(output_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn preview_region_border(
    state: State<'_, RecorderState>,
    region: CaptureRegion,
) -> Result<(), String> {
    show_region_border(state.border_thread_id.clone(), region);
    Ok(())
}

#[tauri::command]
pub fn clear_region_border(state: State<'_, RecorderState>) -> Result<(), String> {
    hide_region_border(&state.border_thread_id);
    Ok(())
}

#[tauri::command]
pub fn list_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let primary = app.primary_monitor().ok().flatten();
    let monitors = app
        .available_monitors()
        .map_err(|e| format!("Failed to list monitors: {e}"))?;

    let mut out = Vec::with_capacity(monitors.len());
    for (idx, m) in monitors.into_iter().enumerate() {
        let pos = m.position();
        let size = m.size();
        let is_primary = primary
            .as_ref()
            .map(|p| p.position() == pos && p.size() == size)
            .unwrap_or(idx == 0);
        let raw_name = m
            .name()
            .cloned()
            .unwrap_or_else(|| format!("Display {}", idx + 1));
        out.push(MonitorInfo {
            index: idx,
            name: raw_name,
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            scale_factor: m.scale_factor(),
            is_primary,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn get_selector_init(state: State<'_, RecorderState>) -> Result<SelectorInitData, String> {
    let bg_path = state.selector_bg.lock().map_err(|e| e.to_string())?.clone();
    let region = state
        .pending_region
        .lock()
        .map_err(|e| e.to_string())?
        .clone();
    let mon = state
        .selector_monitor
        .lock()
        .map_err(|e| e.to_string())?
        .clone();
    let (monitor_x, monitor_y, monitor_w, monitor_h) = mon
        .map(|m| (m.x, m.y, m.width, m.height))
        .unwrap_or((0, 0, 1920, 1080));
    Ok(SelectorInitData {
        bg_path,
        region,
        monitor_x,
        monitor_y,
        monitor_w,
        monitor_h,
    })
}

async fn capture_screen_snapshot(
    app: &AppHandle,
    tracker: &TempTracker,
    mon: &MonitorInfo,
) -> Option<String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out_path = std::env::temp_dir().join(format!("klipz_sel_bg_{stamp}.jpg"));
    tracker.track(out_path.clone());
    let out_str = out_path.to_string_lossy().to_string();

    let mut args: Vec<String> = vec!["-nostdin".into(), "-y".into()];

    #[cfg(target_os = "windows")]
    {
        args.extend([
            "-f".into(),
            "gdigrab".into(),
            "-offset_x".into(),
            mon.x.to_string(),
            "-offset_y".into(),
            mon.y.to_string(),
            "-video_size".into(),
            format!("{}x{}", mon.width, mon.height),
            "-i".into(),
            "desktop".into(),
        ]);
    }
    #[cfg(target_os = "macos")]
    {
        let _ = mon;
        args.extend(["-f".into(), "avfoundation".into(), "-i".into(), "1:none".into()]);
    }
    #[cfg(target_os = "linux")]
    {
        let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":0.0".to_string());
        args.extend([
            "-f".into(),
            "x11grab".into(),
            "-video_size".into(),
            format!("{}x{}", mon.width, mon.height),
            "-i".into(),
            format!("{display}+{},{}", mon.x.max(0), mon.y.max(0)),
        ]);
    }

    args.extend([
        "-frames:v".into(),
        "1".into(),
        "-q:v".into(),
        "3".into(),
        out_str.clone(),
    ]);

    let ok = app
        .shell()
        .sidecar("ffmpeg")
        .ok()?
        .args(args)
        .output()
        .await
        .ok()?
        .status
        .success();

    if ok && out_path.exists() {
        Some(out_str)
    } else {
        None
    }
}

#[tauri::command]
pub async fn open_region_selector(
    app: AppHandle,
    state: State<'_, RecorderState>,
    tracker: State<'_, TempTracker>,
    monitor_index: Option<usize>,
    current_region: Option<CaptureRegion>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("region-selector") {
        let _ = existing.set_focus();
        return Ok(());
    }

    hide_region_border(&state.border_thread_id);

    let monitors = list_monitors(app.clone())?;
    let target_mon = monitor_index
        .and_then(|idx| monitors.iter().find(|m| m.index == idx).cloned())
        .or_else(|| monitors.iter().find(|m| m.is_primary).cloned())
        .or_else(|| monitors.into_iter().next())
        .ok_or_else(|| "No monitors detected".to_string())?;

    let bg = capture_screen_snapshot(&app, &tracker, &target_mon).await;
    if let Ok(mut g) = state.selector_bg.lock() {
        *g = bg;
    }
    if let Ok(mut g) = state.pending_region.lock() {
        *g = current_region;
    }
    if let Ok(mut g) = state.selector_monitor.lock() {
        *g = Some(target_mon.clone());
    }

    let scale = target_mon.scale_factor.max(1.0);
    let x = target_mon.x as f64 / scale;
    let y = target_mon.y as f64 / scale;
    let width = target_mon.width as f64 / scale;
    let height = target_mon.height as f64 / scale;

    WebviewWindowBuilder::new(
        &app,
        "region-selector",
        WebviewUrl::App("index.html?overlay=region".into()),
    )
    .title("Klipz Region Selector")
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .position(x, y)
    .inner_size(width, height)
    .build()
    .map_err(|e| format!("Failed to open region selector: {e}"))?;

    Ok(())
}
