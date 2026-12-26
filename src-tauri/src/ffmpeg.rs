use crate::utils::TempTracker;
use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct VideoMetadata {
    pub path: String,
    pub filename: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct NormRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CompressOptions {
    pub input_path: String,
    pub output_path: String,
    pub start_time: f64,
    pub end_time: f64,
    pub target_size_mb: f64,
    pub mute: bool,
    pub two_pass: bool,
    pub has_audio: bool,
    pub src_width: u32,
    pub src_height: u32,
    pub src_fps: f64,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub hw_encoder: Option<String>,
    #[serde(default)]
    pub strip_metadata: bool,
    #[serde(default)]
    pub rotate: u16,
    #[serde(default = "default_speed")]
    pub speed: f64,
    #[serde(default)]
    pub target_format: Option<String>,
    #[serde(default)]
    pub crop_rect: Option<NormRect>,
    #[serde(default)]
    pub blur_rect: Option<NormRect>,
}

#[derive(Debug, Serialize, Clone)]
pub struct MetadataTag {
    pub scope: String,
    pub key: String,
    pub value: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct MetadataReport {
    pub filename: String,
    pub format_name: String,
    pub chapters_count: usize,
    pub tags: Vec<MetadataTag>,
}

fn default_mode() -> String {
    "compress".to_string()
}

fn default_speed() -> f64 {
    1.0
}

#[derive(Debug, Serialize, Clone)]
pub struct CompareFrames {
    pub before_path: String,
    pub after_path: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct HwEncoderInfo {
    pub encoder: String,
    pub label: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct ProgressPayload {
    pub phase: u8,
    pub total_phases: u8,
    pub percent: f64,
    pub speed: Option<String>,
    pub eta_seconds: Option<u64>,
}

#[derive(Debug, Serialize, Clone)]
pub struct CompressResult {
    pub output_path: String,
    pub final_size_bytes: u64,
    pub video_bitrate_kbps: u32,
    pub target_height: u32,
}

struct EncodingPlan {
    video_bitrate_kbps: u32,
    audio_bitrate_kbps: u32,
    max_height: u32,
    cap_fps_30: bool,
}

fn parse_fps(rate_str: &str) -> f64 {
    if let Some((num_s, den_s)) = rate_str.split_once('/') {
        let num: f64 = num_s.parse().unwrap_or(30.0);
        let den: f64 = den_s.parse().unwrap_or(1.0);
        if den > 0.0 {
            return num / den;
        }
    }
    rate_str.parse().unwrap_or(30.0)
}

fn calculate_encoding_plan(
    duration: f64,
    target_size_mb: f64,
    mute: bool,
    has_audio: bool,
    src_fps: f64,
) -> EncodingPlan {
    let safe_duration = duration.max(0.5);
    let target_kb = target_size_mb * 8192.0;
    let total_budget_kbps = (target_kb * 0.93) / safe_duration;

    let audio_bitrate_kbps = if mute || !has_audio {
        0
    } else if total_budget_kbps > 1500.0 {
        128
    } else {
        96
    };

    let video_bitrate = (total_budget_kbps - audio_bitrate_kbps as f64).max(120.0);
    let video_bitrate_kbps = video_bitrate.round() as u32;

    let (max_height, cap_fps_30) = if video_bitrate > 2500.0 {
        (1080, false)
    } else if video_bitrate >= 1000.0 {
        (720, false)
    } else {
        (480, src_fps > 35.0)
    };

    EncodingPlan {
        video_bitrate_kbps,
        audio_bitrate_kbps,
        max_height,
        cap_fps_30,
    }
}

#[tauri::command]
pub async fn probe_video(app: AppHandle, path: String) -> Result<VideoMetadata, String> {
    let output = app
        .shell()
        .sidecar("ffprobe")
        .map_err(|e| format!("Failed to create ffprobe sidecar: {e}"))?
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            &path,
        ])
        .output()
        .await
        .map_err(|e| format!("Failed to run ffprobe: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffprobe failed: {stderr}"));
    }

    let json: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse ffprobe JSON: {e}"))?;

    let streams = json["streams"]
        .as_array()
        .ok_or_else(|| "No streams found in media file".to_string())?;

    let video_stream = streams
        .iter()
        .find(|s| s["codec_type"] == "video")
        .ok_or_else(|| "No video stream found in file".to_string())?;

    let has_audio = streams.iter().any(|s| s["codec_type"] == "audio");

    let width = video_stream["width"].as_u64().unwrap_or(1920) as u32;
    let height = video_stream["height"].as_u64().unwrap_or(1080) as u32;
    let fps_str = video_stream["r_frame_rate"]
        .as_str()
        .or_else(|| video_stream["avg_frame_rate"].as_str())
        .unwrap_or("30/1");
    let fps = parse_fps(fps_str);

    let duration = json["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| {
            video_stream["duration"]
                .as_str()
                .and_then(|s| s.parse::<f64>().ok())
        })
        .unwrap_or(0.0);

    let size_bytes = json["format"]["size"]
        .as_str()
        .and_then(|s| s.parse::<u64>().ok())
        .or_else(|| std::fs::metadata(&path).ok().map(|m| m.len()))
        .unwrap_or(0);

    let filename = PathBuf::from(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "video.mp4".to_string());

    Ok(VideoMetadata {
        path,
        filename,
        duration,
        width,
        height,
        fps,
        has_audio,
        size_bytes,
    })
}

#[tauri::command]
pub fn cancel_compression(state: State<'_, AppState>) -> Result<(), String> {
    if let Ok(mut cancelled) = state.cancelled.lock() {
        *cancelled = true;
    }
    if let Ok(mut child_guard) = state.active_child.lock() {
        if let Some(child) = child_guard.take() {
            let _ = child.kill();
        }
    }
    Ok(())
}

fn parse_ffmpeg_time(time_str: &str) -> Option<f64> {
    let parts: Vec<&str> = time_str.trim().split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let h: f64 = parts[0].parse().ok()?;
    let m: f64 = parts[1].parse().ok()?;
    let s: f64 = parts[2].parse().ok()?;
    Some(h * 3600.0 + m * 60.0 + s)
}

async fn run_ffmpeg_pass(
    app: &AppHandle,
    state: &State<'_, AppState>,
    args: Vec<String>,
    trim_duration: f64,
    phase: u8,
    total_phases: u8,
) -> Result<(), String> {
    let (mut rx, child) = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
        .args(args)
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg: {e}"))?;

    if let Ok(mut guard) = state.active_child.lock() {
        *guard = Some(child);
    }

    let mut stderr_tail = String::new();
    let mut exit_code: Option<i32> = None;
    let mut last_speed: Option<String> = None;
    let pass_started = std::time::Instant::now();

    let compute_eta = |pct: f64| -> Option<u64> {
        if pct < 1.5 {
            return None;
        }
        let elapsed = pass_started.elapsed().as_secs_f64();
        let remaining = elapsed * ((100.0 - pct) / pct);
        if remaining.is_finite() && remaining >= 0.0 {
            Some(remaining.round() as u64)
        } else {
            None
        }
    };

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(line_bytes) => {
                let line = String::from_utf8_lossy(&line_bytes);
                for part in line.lines() {
                    if let Some(spd) = part.strip_prefix("speed=") {
                        let s = spd.trim();
                        if s != "N/A" && !s.is_empty() {
                            last_speed = Some(s.to_string());
                        }
                    } else if let Some(us_str) = part
                        .strip_prefix("out_time_us=")
                        .or_else(|| part.strip_prefix("out_time_ms="))
                    {
                        if let Ok(us) = us_str.trim().parse::<f64>() {
                            let secs = us / 1_000_000.0;
                            let pct = ((secs / trim_duration.max(0.1)) * 100.0).clamp(0.0, 100.0);
                            let _ = app.emit(
                                "compression-progress",
                                ProgressPayload {
                                    phase,
                                    total_phases,
                                    percent: pct,
                                    speed: last_speed.clone(),
                                    eta_seconds: compute_eta(pct),
                                },
                            );
                        }
                    }
                }
            }
            CommandEvent::Stderr(err_bytes) => {
                let text = String::from_utf8_lossy(&err_bytes);
                if let Some(idx) = text.rfind("time=") {
                    let after = &text[idx + 5..];
                    let time_token = after.split_whitespace().next().unwrap_or("");
                    if let Some(secs) = parse_ffmpeg_time(time_token) {
                        let pct = ((secs / trim_duration.max(0.1)) * 100.0).clamp(0.0, 100.0);
                        let _ = app.emit(
                            "compression-progress",
                            ProgressPayload {
                                phase,
                                total_phases,
                                percent: pct,
                                speed: last_speed.clone(),
                                eta_seconds: compute_eta(pct),
                            },
                        );
                    }
                }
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

    if let Ok(mut guard) = state.active_child.lock() {
        *guard = None;
    }

    let is_cancelled = state.cancelled.lock().map(|c| *c).unwrap_or(false);
    if is_cancelled {
        return Err("Compression cancelled".to_string());
    }

    if exit_code != Some(0) {
        return Err(format!(
            "ffmpeg exited with code {:?}: {}",
            exit_code,
            stderr_tail.trim()
        ));
    }

    Ok(())
}

fn resolve_pixel_rect(r: &NormRect, src_w: u32, src_h: u32) -> (u32, u32, u32, u32) {
    let sw = src_w.max(16);
    let sh = src_h.max(16);
    let x = ((r.x.clamp(0.0, 0.95) * sw as f64).round() as u32) & !1;
    let y = ((r.y.clamp(0.0, 0.95) * sh as f64).round() as u32) & !1;
    let max_w = sw.saturating_sub(x).max(16);
    let max_h = sh.saturating_sub(y).max(16);
    let w = (((r.w.clamp(0.02, 1.0) * sw as f64).round() as u32) & !1).clamp(16, max_w);
    let h = (((r.h.clamp(0.02, 1.0) * sh as f64).round() as u32) & !1).clamp(16, max_h);
    (x, y, w, h)
}

fn build_video_filters(
    crop_rect: &Option<NormRect>,
    src_w: u32,
    src_h: u32,
    base_filters: Vec<String>,
    rotate: u16,
    speed: f64,
) -> Option<String> {
    let mut parts = Vec::new();
    if let Some(cr) = crop_rect {
        let (cx, cy, cw, ch) = resolve_pixel_rect(cr, src_w, src_h);
        parts.push(format!("crop={cw}:{ch}:{cx}:{cy}"));
    }
    parts.extend(base_filters);
    match rotate {
        90 => parts.push("transpose=1".to_string()),
        180 => parts.push("hflip,vflip".to_string()),
        270 => parts.push("transpose=2".to_string()),
        _ => {}
    }
    if (speed - 1.0).abs() > 0.01 {
        parts.push(format!("setpts=PTS/{speed:.3}"));
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(","))
    }
}

fn append_video_filter_args(
    args: &mut Vec<String>,
    options: &CompressOptions,
    linear_vf: &str,
    map_audio: bool,
) {
    if let Some(ref br) = options.blur_rect {
        let (bx, by, bw, bh) = resolve_pixel_rect(br, options.src_width, options.src_height);
        let tail = if linear_vf == "null" || linear_vf.is_empty() {
            String::new()
        } else {
            format!(",{linear_vf}")
        };
        let graph = format!(
            "[0:v]split[klipz_m][klipz_b];[klipz_b]crop={bw}:{bh}:{bx}:{by},boxblur=20:2[klipz_bl];[klipz_m][klipz_bl]overlay={bx}:{by}{tail}[klipz_v]"
        );
        args.extend(["-filter_complex".into(), graph, "-map".into(), "[klipz_v]".into()]);
        if map_audio {
            args.extend(["-map".into(), "0:a?".into()]);
        }
    } else if !linear_vf.is_empty() && linear_vf != "null" {
        args.extend(["-vf".into(), linear_vf.into()]);
    }
}

fn build_audio_filter(speed: f64) -> Option<String> {
    if (speed - 1.0).abs() <= 0.01 {
        return None;
    }
    let clamped = speed.clamp(0.5, 2.0);
    Some(format!("atempo={clamped:.3}"))
}

#[tauri::command]
pub async fn compress_video(
    app: AppHandle,
    state: State<'_, AppState>,
    tracker: State<'_, TempTracker>,
    options: CompressOptions,
) -> Result<CompressResult, String> {
    if let Ok(mut cancelled) = state.cancelled.lock() {
        *cancelled = false;
    }

    let speed = if options.speed > 0.1 {
        options.speed.clamp(0.5, 2.0)
    } else {
        1.0
    };
    let raw_trim = (options.end_time - options.start_time).max(0.5);
    let trim_duration = (raw_trim / speed).max(0.5);
    let plan = calculate_encoding_plan(
        trim_duration,
        options.target_size_mb,
        options.mute,
        options.has_audio,
        options.src_fps,
    );

    let mut base_vf = vec![format!("scale=-2:'min(ih,{})'", plan.max_height)];
    if plan.cap_fps_30 {
        base_vf.push("fps=30".to_string());
    }
    let vf = build_video_filters(
        &options.crop_rect,
        options.src_width,
        options.src_height,
        base_vf,
        options.rotate,
        speed,
    )
    .unwrap_or_else(|| "null".to_string());
    let af = build_audio_filter(speed);

    let start_str = format!("{:.3}", options.start_time);
    let dur_str = format!("{:.3}", raw_trim);
    let vb_str = format!("{}k", plan.video_bitrate_kbps);

    let pass_log_path = std::env::temp_dir().join(format!("klipz_pass_{}", std::process::id()));
    tracker.track(PathBuf::from(format!("{}-0.log", pass_log_path.to_string_lossy())));
    tracker.track(PathBuf::from(format!("{}-0.log.mbtree", pass_log_path.to_string_lossy())));
    let pass_log_str = pass_log_path.to_string_lossy().to_string();
    let null_sink = if cfg!(windows) { "NUL" } else { "/dev/null" };

    match options.mode.as_str() {
        "convert" => {
            let fmt = options
                .target_format
                .as_deref()
                .unwrap_or("mp4")
                .to_lowercase();
            let mut conv_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-ss".into(),
                start_str,
                "-i".into(),
                options.input_path.clone(),
                "-t".into(),
                dur_str,
            ];

            if fmt == "mp3" || fmt == "m4a" {
                conv_args.push("-vn".into());
                if let Some(ref af_str) = af {
                    conv_args.extend(["-af".into(), af_str.clone()]);
                }
                if fmt == "mp3" {
                    conv_args.extend(["-c:a".into(), "libmp3lame".into(), "-b:a".into(), "192k".into()]);
                } else {
                    conv_args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "192k".into()]);
                }
            } else {
                let conv_vf = build_video_filters(
                    &options.crop_rect,
                    options.src_width,
                    options.src_height,
                    vec!["scale=trunc(iw/2)*2:trunc(ih/2)*2".to_string()],
                    options.rotate,
                    speed,
                )
                .unwrap_or_else(|| "scale=trunc(iw/2)*2:trunc(ih/2)*2".to_string());
                let keep_audio = !(options.mute || !options.has_audio);
                append_video_filter_args(&mut conv_args, &options, &conv_vf, keep_audio);

                match fmt.as_str() {
                    "avi" => {
                        conv_args.extend(["-c:v".into(), "libxvid".into(), "-q:v".into(), "4".into()]);
                    }
                    "webm" => {
                        conv_args.extend([
                            "-c:v".into(),
                            "libvpx-vp9".into(),
                            "-crf".into(),
                            "30".into(),
                            "-b:v".into(),
                            "0".into(),
                            "-deadline".into(),
                            "realtime".into(),
                            "-cpu-used".into(),
                            "4".into(),
                        ]);
                    }
                    _ => {
                        let hw = options.hw_encoder.as_deref().unwrap_or("");
                        let use_hw = !hw.is_empty();
                        conv_args.extend([
                            "-c:v".into(),
                            if use_hw { hw.into() } else { "libx264".into() },
                        ]);
                        if !use_hw {
                            conv_args.extend(["-preset".into(), "fast".into(), "-crf".into(), "22".into()]);
                        } else if hw == "h264_nvenc" {
                            conv_args.extend(["-preset".into(), "p4".into(), "-cq".into(), "23".into()]);
                        }
                        conv_args.extend(["-pix_fmt".into(), "yuv420p".into()]);
                    }
                }

                if options.mute || !options.has_audio {
                    conv_args.push("-an".into());
                } else {
                    if let Some(ref af_str) = af {
                        conv_args.extend(["-af".into(), af_str.clone()]);
                    }
                    match fmt.as_str() {
                        "avi" => conv_args.extend(["-c:a".into(), "libmp3lame".into(), "-b:a".into(), "192k".into()]),
                        "webm" => conv_args.extend(["-c:a".into(), "libopus".into(), "-b:a".into(), "128k".into()]),
                        _ => conv_args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "160k".into()]),
                    }
                }

                if fmt == "mp4" || fmt == "mov" {
                    conv_args.extend(["-movflags".into(), "+faststart".into()]);
                }
            }

            if options.strip_metadata {
                conv_args.extend([
                    "-map_metadata".into(),
                    "-1".into(),
                    "-map_chapters".into(),
                    "-1".into(),
                    "-fflags".into(),
                    "+bitexact".into(),
                ]);
            }

            conv_args.extend([
                "-progress".into(),
                "pipe:1".into(),
                options.output_path.clone(),
            ]);
            run_ffmpeg_pass(&app, &state, conv_args, trim_duration, 1, 1).await?;
        }
        "clean_meta" => {
            let clean_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-i".into(),
                options.input_path.clone(),
                "-map".into(),
                "0".into(),
                "-c".into(),
                "copy".into(),
                "-map_metadata".into(),
                "-1".into(),
                "-map_chapters".into(),
                "-1".into(),
                "-fflags".into(),
                "+bitexact".into(),
                "-progress".into(),
                "pipe:1".into(),
                options.output_path.clone(),
            ];
            run_ffmpeg_pass(&app, &state, clean_args, trim_duration, 1, 1).await?;
        }
        "copy" => {
            let mut copy_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-ss".into(),
                start_str,
                "-i".into(),
                options.input_path.clone(),
                "-t".into(),
                dur_str,
                "-c:v".into(),
                "copy".into(),
            ];
            if options.mute || !options.has_audio {
                copy_args.push("-an".into());
            } else {
                copy_args.extend(["-c:a".into(), "copy".into()]);
            }
            if options.strip_metadata {
                copy_args.extend([
                    "-map_metadata".into(),
                    "-1".into(),
                    "-map_chapters".into(),
                    "-1".into(),
                    "-fflags".into(),
                    "+bitexact".into(),
                ]);
            }
            copy_args.extend([
                "-avoid_negative_ts".into(),
                "make_zero".into(),
                "-movflags".into(),
                "+faststart".into(),
                "-progress".into(),
                "pipe:1".into(),
                options.output_path.clone(),
            ]);
            run_ffmpeg_pass(&app, &state, copy_args, trim_duration, 1, 1).await?;
        }
        "gif" => {
            let gif_base = vec![
                "fps=12,scale='min(480,iw)':-1:flags=lanczos".to_string(),
            ];
            let pre_gif = build_video_filters(
                &options.crop_rect,
                options.src_width,
                options.src_height,
                gif_base,
                options.rotate,
                speed,
            )
            .unwrap_or_else(|| "fps=12".to_string());
            let gif_filter = format!(
                "{pre_gif},split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer"
            );
            let mut gif_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-ss".into(),
                start_str,
                "-i".into(),
                options.input_path.clone(),
                "-t".into(),
                dur_str,
            ];
            if options.blur_rect.is_some() {
                let (bx, by, bw, bh) = resolve_pixel_rect(
                    options.blur_rect.as_ref().unwrap(),
                    options.src_width,
                    options.src_height,
                );
                let full_graph = format!(
                    "[0:v]split[km][kb];[kb]crop={bw}:{bh}:{bx}:{by},boxblur=20:2[kbl];[km][kbl]overlay={bx}:{by},{gif_filter}[kv]"
                );
                gif_args.extend(["-filter_complex".into(), full_graph, "-map".into(), "[kv]".into()]);
            } else {
                gif_args.extend(["-vf".into(), gif_filter]);
            }
            gif_args.extend([
                "-loop".into(),
                "0".into(),
                "-progress".into(),
                "pipe:1".into(),
                options.output_path.clone(),
            ]);
            run_ffmpeg_pass(&app, &state, gif_args, trim_duration, 1, 1).await?;
        }
        "note" => {
            let note_vf = build_video_filters(
                &options.crop_rect,
                options.src_width,
                options.src_height,
                vec!["crop='min(iw,ih)':'min(iw,ih)',scale=640:640,fps=30".to_string()],
                options.rotate,
                speed,
            )
            .unwrap();
            let hw = options.hw_encoder.as_deref().unwrap_or("");
            let use_hw = !hw.is_empty();
            let mut note_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-ss".into(),
                start_str,
                "-i".into(),
                options.input_path.clone(),
                "-t".into(),
                dur_str,
            ];
            append_video_filter_args(&mut note_args, &options, &note_vf, plan.audio_bitrate_kbps > 0);
            note_args.extend([
                "-c:v".into(),
                if use_hw { hw.into() } else { "libx264".into() },
            ]);
            if !use_hw {
                note_args.extend(["-preset".into(), "fast".into()]);
            } else if hw == "h264_nvenc" {
                note_args.extend(["-preset".into(), "p4".into()]);
            }
            note_args.extend([
                "-b:v".into(),
                vb_str.clone(),
                "-maxrate".into(),
                format!("{}k", (plan.video_bitrate_kbps as f64 * 1.25).round() as u32),
                "-bufsize".into(),
                format!("{}k", plan.video_bitrate_kbps * 2),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
            if plan.audio_bitrate_kbps == 0 {
                note_args.push("-an".into());
            } else {
                if let Some(ref af_str) = af {
                    note_args.extend(["-af".into(), af_str.clone()]);
                }
                note_args.extend([
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    format!("{}k", plan.audio_bitrate_kbps),
                ]);
            }
            if options.strip_metadata {
                note_args.extend([
                    "-map_metadata".into(),
                    "-1".into(),
                    "-map_chapters".into(),
                    "-1".into(),
                    "-fflags".into(),
                    "+bitexact".into(),
                ]);
            }
            note_args.extend([
                "-movflags".into(),
                "+faststart".into(),
                "-progress".into(),
                "pipe:1".into(),
                options.output_path.clone(),
            ]);
            run_ffmpeg_pass(&app, &state, note_args, trim_duration, 1, 1).await?;
        }
        _ if options.two_pass && options.hw_encoder.is_none() => {
            // Pass 1 (CPU libx264 2-pass)
            let mut pass1_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-ss".into(),
                start_str.clone(),
                "-i".into(),
                options.input_path.clone(),
                "-t".into(),
                dur_str.clone(),
            ];
            append_video_filter_args(&mut pass1_args, &options, &vf, false);
            pass1_args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                "fast".into(),
                "-b:v".into(),
                vb_str.clone(),
                "-pass:v".into(),
                "1".into(),
                "-passlogfile:v".into(),
                pass_log_str.clone(),
                "-an".into(),
                "-f".into(),
                "null".into(),
                "-progress".into(),
                "pipe:1".into(),
                null_sink.into(),
            ]);

            run_ffmpeg_pass(&app, &state, pass1_args, trim_duration, 1, 2).await?;

            // Pass 2
            let mut pass2_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-ss".into(),
                start_str,
                "-i".into(),
                options.input_path.clone(),
                "-t".into(),
                dur_str,
            ];
            append_video_filter_args(&mut pass2_args, &options, &vf, plan.audio_bitrate_kbps > 0);
            pass2_args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                "fast".into(),
                "-b:v".into(),
                vb_str,
                "-pass:v".into(),
                "2".into(),
                "-passlogfile:v".into(),
                pass_log_str.clone(),
            ]);

            if plan.audio_bitrate_kbps == 0 {
                pass2_args.push("-an".into());
            } else {
                if let Some(ref af_str) = af {
                    pass2_args.extend(["-af".into(), af_str.clone()]);
                }
                pass2_args.extend([
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    format!("{}k", plan.audio_bitrate_kbps),
                ]);
            }

            if options.strip_metadata {
                pass2_args.extend([
                    "-map_metadata".into(),
                    "-1".into(),
                    "-map_chapters".into(),
                    "-1".into(),
                    "-fflags".into(),
                    "+bitexact".into(),
                ]);
            }
            pass2_args.extend([
                "-movflags".into(),
                "+faststart".into(),
                "-progress".into(),
                "pipe:1".into(),
                options.output_path.clone(),
            ]);

            let res = run_ffmpeg_pass(&app, &state, pass2_args, trim_duration, 2, 2).await;
            let _ = std::fs::remove_file(format!("{pass_log_str}-0.log"));
            let _ = std::fs::remove_file(format!("{pass_log_str}-0.log.mbtree"));
            res?;
        }
        _ => {
            // 1-pass fast mode (CPU or HW encoder)
            let hw = options.hw_encoder.as_deref().unwrap_or("");
            let use_hw = !hw.is_empty();
            let mut single_args = vec![
                "-nostdin".into(),
                "-y".into(),
                "-ss".into(),
                start_str,
                "-i".into(),
                options.input_path.clone(),
                "-t".into(),
                dur_str,
            ];
            append_video_filter_args(&mut single_args, &options, &vf, plan.audio_bitrate_kbps > 0);
            single_args.extend([
                "-c:v".into(),
                if use_hw { hw.into() } else { "libx264".into() },
            ]);
            if !use_hw {
                single_args.extend(["-preset".into(), "fast".into()]);
            } else if hw == "h264_nvenc" {
                single_args.extend(["-preset".into(), "p4".into()]);
            }
            single_args.extend([
                "-b:v".into(),
                vb_str.clone(),
                "-maxrate".into(),
                format!("{}k", (plan.video_bitrate_kbps as f64 * 1.25).round() as u32),
                "-bufsize".into(),
                format!("{}k", plan.video_bitrate_kbps * 2),
            ]);

            if plan.audio_bitrate_kbps == 0 {
                single_args.push("-an".into());
            } else {
                if let Some(ref af_str) = af {
                    single_args.extend(["-af".into(), af_str.clone()]);
                }
                single_args.extend([
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    format!("{}k", plan.audio_bitrate_kbps),
                ]);
            }

            if options.strip_metadata {
                single_args.extend([
                    "-map_metadata".into(),
                    "-1".into(),
                    "-map_chapters".into(),
                    "-1".into(),
                    "-fflags".into(),
                    "+bitexact".into(),
                ]);
            }
            single_args.extend([
                "-movflags".into(),
                "+faststart".into(),
                "-progress".into(),
                "pipe:1".into(),
                options.output_path.clone(),
            ]);

            run_ffmpeg_pass(&app, &state, single_args, trim_duration, 1, 1).await?;
        }
    }

    let final_size_bytes = std::fs::metadata(&options.output_path)
        .map(|m| m.len())
        .unwrap_or(0);

    Ok(CompressResult {
        output_path: options.output_path,
        final_size_bytes,
        video_bitrate_kbps: plan.video_bitrate_kbps,
        target_height: plan.max_height.min(options.src_height),
    })
}

#[tauri::command]
pub async fn detect_hw_encoder(app: AppHandle) -> Result<Option<HwEncoderInfo>, String> {
    let output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
        .args(["-nostdin", "-hide_banner", "-encoders"])
        .output()
        .await
        .map_err(|e| format!("Failed to query ffmpeg encoders: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let candidates: &[(&str, &str)] = if cfg!(target_os = "macos") {
        &[("h264_videotoolbox", "VideoToolbox (GPU)")]
    } else {
        &[
            ("h264_nvenc", "NVENC (NVIDIA GPU)"),
            ("h264_amf", "AMF (AMD GPU)"),
            ("h264_qsv", "QSV (Intel GPU)"),
        ]
    };

    for (enc, label) in candidates {
        if stdout.contains(enc) {
            return Ok(Some(HwEncoderInfo {
                encoder: (*enc).to_string(),
                label: (*label).to_string(),
            }));
        }
    }
    Ok(None)
}

#[tauri::command]
pub fn resolve_output_next_to_source(
    input_path: String,
    target_size_mb: f64,
    mode: Option<String>,
    target_format: Option<String>,
) -> String {
    let input = PathBuf::from(&input_path);
    let parent = input.parent().unwrap_or_else(|| std::path::Path::new("."));
    let stem = input
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "video".to_string());
    let size_label = if (target_size_mb.fract()).abs() < 0.01 {
        format!("{}", target_size_mb.round() as u32)
    } else {
        format!("{target_size_mb:.1}")
    };

    let orig_ext = input
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| !e.is_empty())
        .unwrap_or("mp4")
        .to_string();

    let fmt_ext = target_format
        .as_deref()
        .unwrap_or("mp4")
        .to_lowercase();

    let (suffix, ext) = match mode.as_deref() {
        Some("clean_meta") => ("klipz_clean".to_string(), orig_ext),
        Some("merge") => ("klipz_merged".to_string(), "mp4".to_string()),
        Some("convert") => ("klipz_conv".to_string(), fmt_ext),
        Some("copy") => ("klipz_trim".to_string(), "mp4".to_string()),
        Some("note") => ("klipz_circle".to_string(), "mp4".to_string()),
        Some("gif") => ("klipz".to_string(), "gif".to_string()),
        _ => (format!("klipz_{size_label}MB"), "mp4".to_string()),
    };

    let mut candidate = parent.join(format!("{stem}_{suffix}.{ext}"));
    let mut counter = 2u32;
    while candidate.exists() && counter < 1000 {
        candidate = parent.join(format!("{stem}_{suffix}_{counter}.{ext}"));
        counter += 1;
    }
    candidate.to_string_lossy().to_string()
}

#[tauri::command]
pub async fn extract_preview_frame(
    app: AppHandle,
    tracker: State<'_, TempTracker>,
    path: String,
    time_seconds: f64,
) -> Result<String, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out_path =
        std::env::temp_dir().join(format!("klipz_preview_{}_{}.jpg", std::process::id(), stamp));
    tracker.track(out_path.clone());
    let out_str = out_path.to_string_lossy().to_string();
    let t_str = format!("{:.2}", time_seconds.max(0.0));

    let output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
        .args([
            "-nostdin",
            "-y",
            "-ss",
            &t_str,
            "-i",
            &path,
            "-frames:v",
            "1",
            "-vf",
            "scale='min(960,iw)':-2",
            "-q:v",
            "4",
            &out_str,
        ])
        .output()
        .await
        .map_err(|e| format!("Failed to extract preview frame: {e}"))?;

    if !output.status.success() || !out_path.exists() {
        return Err("Could not extract preview frame".to_string());
    }

    Ok(out_str)
}

#[tauri::command]
pub async fn extract_compare_frames(
    app: AppHandle,
    tracker: State<'_, TempTracker>,
    before_path: String,
    after_path: String,
    before_time: f64,
    after_time: f64,
) -> Result<CompareFrames, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let before_out = std::env::temp_dir().join(format!(
        "klipz_cmp_before_{}_{}.jpg",
        std::process::id(),
        stamp
    ));
    let after_out = std::env::temp_dir().join(format!(
        "klipz_cmp_after_{}_{}.jpg",
        std::process::id(),
        stamp
    ));
    tracker.track(before_out.clone());
    tracker.track(after_out.clone());

    let before_str = before_out.to_string_lossy().to_string();
    let after_str = after_out.to_string_lossy().to_string();

    for (src, t, out) in [
        (&before_path, before_time.max(0.0), &before_str),
        (&after_path, after_time.max(0.0), &after_str),
    ] {
        let t_str = format!("{t:.2}");
        let res = app
            .shell()
            .sidecar("ffmpeg")
            .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
            .args([
                "-nostdin",
                "-y",
                "-ss",
                &t_str,
                "-i",
                src,
                "-frames:v",
                "1",
                "-vf",
                "scale='min(1280,iw)':-2",
                "-q:v",
                "2",
                out,
            ])
            .output()
            .await
            .map_err(|e| format!("Failed to extract compare frame: {e}"))?;

        if !res.status.success() {
            return Err("Failed to extract comparison frame".to_string());
        }
    }

    Ok(CompareFrames {
        before_path: before_str,
        after_path: after_str,
    })
}

#[tauri::command]
pub async fn inspect_metadata(app: AppHandle, path: String) -> Result<MetadataReport, String> {
    let output = app
        .shell()
        .sidecar("ffprobe")
        .map_err(|e| format!("Failed to create ffprobe sidecar: {e}"))?
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_chapters",
            "-show_streams",
            &path,
        ])
        .output()
        .await
        .map_err(|e| format!("Failed to run ffprobe: {e}"))?;

    if !output.status.success() {
        return Err("ffprobe failed to read metadata".to_string());
    }

    let json: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse ffprobe JSON: {e}"))?;

    let mut tags = Vec::new();
    if let Some(obj) = json["format"]["tags"].as_object() {
        for (k, v) in obj {
            tags.push(MetadataTag {
                scope: "Container".to_string(),
                key: k.clone(),
                value: v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()),
            });
        }
    }

    if let Some(streams) = json["streams"].as_array() {
        for s in streams {
            let codec_type = s["codec_type"].as_str().unwrap_or("stream");
            let scope = match codec_type {
                "video" => "Video",
                "audio" => "Audio",
                _ => "Stream",
            };
            if let Some(obj) = s["tags"].as_object() {
                for (k, v) in obj {
                    tags.push(MetadataTag {
                        scope: scope.to_string(),
                        key: k.clone(),
                        value: v.as_str().map(|sv| sv.to_string()).unwrap_or_else(|| v.to_string()),
                    });
                }
            }
        }
    }

    let chapters_count = json["chapters"].as_array().map(|a| a.len()).unwrap_or(0);
    let format_name = json["format"]["format_name"]
        .as_str()
        .unwrap_or("unknown")
        .to_string();
    let filename = PathBuf::from(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());

    Ok(MetadataReport {
        filename,
        format_name,
        chapters_count,
        tags,
    })
}

#[tauri::command]
pub async fn merge_videos(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
    output_path: String,
    strip_metadata: bool,
) -> Result<CompressResult, String> {
    if paths.len() < 2 {
        return Err("Select at least 2 videos to merge".to_string());
    }
    if let Ok(mut cancelled) = state.cancelled.lock() {
        *cancelled = false;
    }

    let mut metas = Vec::with_capacity(paths.len());
    for p in &paths {
        metas.push(probe_video(app.clone(), p.clone()).await?);
    }

    let target_w = (metas[0].width.min(1920).max(16)) & !1;
    let target_h = (metas[0].height.min(1080).max(16)) & !1;
    let total_dur: f64 = metas.iter().map(|m| m.duration).sum::<f64>().max(0.5);

    let mut args: Vec<String> = vec!["-nostdin".into(), "-y".into()];
    for p in &paths {
        args.extend(["-i".into(), p.clone()]);
    }

    let mut filter_parts = Vec::new();
    let mut concat_inputs = String::new();
    for (i, m) in metas.iter().enumerate() {
        filter_parts.push(format!(
            "[{i}:v]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v{i}]"
        ));
        if m.has_audio {
            filter_parts.push(format!(
                "[{i}:a]aformat=sample_rates=48000:channel_layouts=stereo[a{i}]"
            ));
        } else {
            let d = m.duration.max(0.1);
            filter_parts.push(format!(
                "aevalsrc=0:s=48000:c=stereo:d={d:.3}[a{i}]"
            ));
        }
        concat_inputs.push_str(&format!("[v{i}][a{i}]"));
    }

    filter_parts.push(format!(
        "{concat_inputs}concat=n={}:v=1:a=1[outv][outa]",
        metas.len()
    ));

    args.extend([
        "-filter_complex".into(),
        filter_parts.join(";"),
        "-map".into(),
        "[outv]".into(),
        "-map".into(),
        "[outa]".into(),
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "fast".into(),
        "-crf".into(),
        "22".into(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "160k".into(),
    ]);

    if strip_metadata {
        args.extend([
            "-map_metadata".into(),
            "-1".into(),
            "-map_chapters".into(),
            "-1".into(),
            "-fflags".into(),
            "+bitexact".into(),
        ]);
    }

    args.extend([
        "-movflags".into(),
        "+faststart".into(),
        "-progress".into(),
        "pipe:1".into(),
        output_path.clone(),
    ]);

    run_ffmpeg_pass(&app, &state, args, total_dur, 1, 1).await?;

    let final_size_bytes = std::fs::metadata(&output_path)
        .map(|m| m.len())
        .unwrap_or(0);

    Ok(CompressResult {
        output_path,
        final_size_bytes,
        video_bitrate_kbps: 0,
        target_height: target_h,
    })
}
