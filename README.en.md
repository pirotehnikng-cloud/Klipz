<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="Klipz logo" />
  <h1>Klipz</h1>
  <p><strong>Compact desktop video trimmer, screen recorder, format converter & image tool powered by Rust + Tauri v2 + FFmpeg.</strong></p>
  <p>
    <a href="https://github.com/pirotehnikng-cloud/Klipz/releases">
      <img src="https://img.shields.io/github/v/release/pirotehnikng-cloud/Klipz?style=flat-square&color=0d9488&label=release" alt="Latest release" />
    </a>
    <a href="https://github.com/pirotehnikng-cloud/Klipz/releases">
      <img src="https://img.shields.io/github/downloads/pirotehnikng-cloud/Klipz/total?style=flat-square&color=10b981&label=downloads" alt="Total downloads" />
    </a>
    <a href="./LICENSE">
      <img src="https://img.shields.io/github/license/pirotehnikng-cloud/Klipz?style=flat-square&color=34d399" alt="License" />
    </a>
  </p>
  <p>
    <a href="./README.md">Русский</a> · <strong>English</strong>
    &nbsp;|&nbsp;
    <a href="https://github.com/pirotehnikng-cloud/Klipz/releases"><strong>Download</strong></a>
    ·
    <a href="https://github.com/pirotehnikng-cloud/Klipz/actions"><strong>CI</strong></a>
    ·
    <a href="./SPEC.md"><strong>SPEC.md</strong></a>
  </p>
</div>

---

## Features (v0.8.0)

| Module | What Klipz does |
| :--- | :--- |
| **Compress to Size** | Hit exact limits (`10 / 25 / 50 MB` or custom) with `2-pass` / `1-pass`, smart auto-downscale (`1080p → 720p → 480p`), and GPU accel (`NVENC`, `AMF`, `QSV`, `VideoToolbox`). |
| **Trim & Convert** | Instant lossless trim (`-c copy`), transcoding (`MP4`, `AVI`, `MKV`, `MOV`, `WebM`, `MP3`, `M4A`), rotation (`90°/180°/270°`), speed (`0.5x–2x`). |
| **Video Crop & Blur** | Interactive frame crop (`16:9`, `9:16`, `1:1`, custom) and region blur (`boxblur`) to hide sensitive info. |
| **Circles & GIF** | Square `640×640` (`30 fps`) crop for Telegram video notes and palette-optimized `.gif` (`palettegen`/`paletteuse`). |
| **Batch Queue & Merge** | Batch compress, convert, strip metadata, or **merge multiple clips** into a single MP4 with reordering. |
| **Metadata Inspector** | Inspect embedded container/stream tags & chapters, or strip everything losslessly (`-map_metadata -1`). |
| **Screen Recorder** | Full display or movable/resizable region (multi-monitor aware), native click-through border (`WDA_EXCLUDEFROMCAPTURE` on Windows), mic + **Windows system audio (WASAPI loopback)**, `Ctrl+Shift+R` hotkey, system tray, and auto-minimize. |
| **Images & Annotations** | Viewer, **annotation editor** (arrow, box, blur, crop), and batch converter (`JPG`, `PNG`, `WebP`, `AVIF`, `BMP`) with resize and EXIF/GPS stripping. |
| **Desktop UX** | OS "Open with Klipz" file associations, copy output file to clipboard (`Ctrl+V` into messengers), **Before / After** split comparison, automatic temp cleanup, `RU / EN` UI, update checker. |

## Download

Pre-built binaries are available on [Releases](https://github.com/pirotehnikng-cloud/Klipz/releases):
- **Windows (x64):** `.exe` (NSIS), `.msi`, and portable `Klipz-portable-win-x64.zip`
- **macOS (Apple Silicon & Intel):** `.dmg` (`aarch64` / `x64`)
- **Linux (x64):** `.AppImage` and `.deb`

## Build from Source

Requires **Node.js (v20+)**, **Rust**, and **Tauri CLI**.

```bash
git clone https://github.com/pirotehnikng-cloud/Klipz.git
cd Klipz
npm install
```

Place target-suffixed `ffmpeg` and `ffprobe` binaries in `src-tauri/binaries/`, then run:

```bash
npm run tauri dev    # Development
npm run tauri build  # Release build
```

Automated multi-platform CI builds are configured in [`.github/workflows/build.yml`](./.github/workflows/build.yml).

## License

Licensed under [GPL-3.0](./LICENSE).
