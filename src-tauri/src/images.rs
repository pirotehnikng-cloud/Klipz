use crate::utils::TempTracker;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, State};
use tauri_plugin_shell::ShellExt;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImageMetadata {
    pub path: String,
    pub filename: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
    pub codec: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImageConvertOptions {
    pub input_path: String,
    pub output_path: String,
    pub format: String,
    pub quality: u8,
    pub max_width: Option<u32>,
    pub strip_metadata: bool,
}

#[derive(Debug, Serialize, Clone)]
pub struct ImageConvertResult {
    pub output_path: String,
    pub final_size_bytes: u64,
}

#[tauri::command]
pub async fn probe_image(app: AppHandle, path: String) -> Result<ImageMetadata, String> {
    let output = app
        .shell()
        .sidecar("ffprobe")
        .map_err(|e| format!("Failed to create ffprobe sidecar: {e}"))?
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_streams",
            &path,
        ])
        .output()
        .await
        .map_err(|e| format!("Failed to run ffprobe: {e}"))?;

    if !output.status.success() {
        return Err("Failed to read image metadata".to_string());
    }

    let json: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse ffprobe JSON: {e}"))?;

    let stream = json["streams"]
        .as_array()
        .and_then(|s| s.first())
        .ok_or_else(|| "No image stream found".to_string())?;

    let width = stream["width"].as_u64().unwrap_or(0) as u32;
    let height = stream["height"].as_u64().unwrap_or(0) as u32;
    let codec = stream["codec_name"]
        .as_str()
        .unwrap_or("image")
        .to_string();

    let size_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    let filename = PathBuf::from(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "image".to_string());

    Ok(ImageMetadata {
        path,
        filename,
        width,
        height,
        size_bytes,
        codec,
    })
}

#[tauri::command]
pub fn resolve_image_output_next_to_source(input_path: String, format: String) -> String {
    let input = PathBuf::from(&input_path);
    let parent = input.parent().unwrap_or_else(|| std::path::Path::new("."));
    let stem = input
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "image".to_string());
    let ext = format.to_lowercase();

    let mut candidate = parent.join(format!("{stem}_klipz.{ext}"));
    let mut counter = 2u32;
    while candidate.exists() && counter < 1000 {
        candidate = parent.join(format!("{stem}_klipz_{counter}.{ext}"));
        counter += 1;
    }
    candidate.to_string_lossy().to_string()
}

#[tauri::command]
pub async fn convert_image(
    app: AppHandle,
    options: ImageConvertOptions,
) -> Result<ImageConvertResult, String> {
    let fmt = options.format.to_lowercase();
    let q = options.quality.clamp(1, 100);

    let mut args: Vec<String> = vec![
        "-nostdin".into(),
        "-y".into(),
        "-i".into(),
        options.input_path.clone(),
    ];

    if let Some(mw) = options.max_width {
        if mw > 0 {
            args.extend(["-vf".into(), format!("scale='min({mw},iw)':-2")]);
        }
    }

    if options.strip_metadata {
        args.extend(["-map_metadata".into(), "-1".into()]);
    }

    args.extend(["-frames:v".into(), "1".into()]);

    match fmt.as_str() {
        "jpg" | "jpeg" => {
            // Map 1..100 quality -> ffmpeg mjpeg qscale 31..2
            let qscale = (31.0 - ((q as f64 - 1.0) / 99.0) * 29.0).round() as u8;
            args.extend(["-q:v".into(), qscale.to_string()]);
        }
        "webp" => {
            args.extend(["-c:v".into(), "libwebp".into(), "-quality".into(), q.to_string()]);
        }
        "avif" => {
            // Map 1..100 quality -> crf 55..15
            let crf = (55.0 - ((q as f64 - 1.0) / 99.0) * 40.0).round() as u8;
            args.extend([
                "-c:v".into(),
                "libaom-av1".into(),
                "-still-picture".into(),
                "1".into(),
                "-crf".into(),
                crf.to_string(),
            ]);
        }
        _ => {}
    }

    args.push(options.output_path.clone());

    let output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Failed to create ffmpeg sidecar: {e}"))?
        .args(args)
        .output()
        .await
        .map_err(|e| format!("Failed to convert image: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Image conversion failed: {}", stderr.trim()));
    }

    let final_size_bytes = std::fs::metadata(&options.output_path)
        .map(|m| m.len())
        .unwrap_or(0);

    Ok(ImageConvertResult {
        output_path: options.output_path,
        final_size_bytes,
    })
}

#[tauri::command]
pub fn save_temp_png(
    tracker: State<'_, TempTracker>,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out_path = std::env::temp_dir().join(format!("klipz_annot_{}_{}.png", std::process::id(), stamp));
    std::fs::write(&out_path, &bytes).map_err(|e| format!("Failed to write temp PNG: {e}"))?;
    tracker.track(out_path.clone());
    Ok(out_path.to_string_lossy().to_string())
}
