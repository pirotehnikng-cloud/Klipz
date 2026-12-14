<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="Klipz logo" />
  <h1>Klipz</h1>
  <p><strong>Compact desktop video trimmer & compressor to exact file size.</strong><br/>Компактный сжиматель и обрезатель видео «под размер» на <strong>Rust + Tauri v2 + FFmpeg</strong>.</p>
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
    <a href="https://github.com/pirotehnikng-cloud/Klipz/releases"><strong>Download / Скачать</strong></a>
    ·
    <a href="https://github.com/pirotehnikng-cloud/Klipz/actions"><strong>CI Builds</strong></a>
    ·
    <a href="./SPEC.md"><strong>SPEC.md</strong></a>
  </p>
</div>

---

## Возможности (v0.5.0)

- **Запись с экрана (Screen Recording):** весь экран или выбор области мышью (прозрачный оверлей), `30 / 60 fps`, выбор микрофона — после остановки запись **сразу открывается в Klipz** для обрезки и сжатия.

- **Drag & Drop** видеофайла в окно (`MP4`, `MOV`, `MKV`, `AVI`, `WebM`) — 100% локально, без облаков и подписок.
- **4 режима работы:**
  - **Сжать (`Compress`):** точное попадание в `10 / 25 / 50 МБ` или свой лимит (`2-pass` / `1-pass`).
  - **Без перекодирования (`Fast Trim`):** мгновенная нарезка отрезка (`-c copy`) без потери качества.
  - **Кружок Telegram (`Circle 1:1`):** квадратный кроп `640×640`, `30 fps` под лимит размера.
  - **GIF:** оптимизированный `.gif` (`12 fps`, палитра `palettegen`/`paletteuse`).
- **Аппаратное ускорение (GPU):** авто-определение `NVENC`, `AMF`, `QSV` и `VideoToolbox` для быстрого режима и кружков.
- **Умный плеер и таймлайн:** две ручки `[От — До]`, точный ввод таймкодов (`HH:MM:SS` / `MM:SS`), кнопки `Отсюда` / `Досюда` и **фоллбэк превью-кадров** для `MKV`/`AC3`.
- **Умное авто-масштабирование и контроль качества:**
  - `> 2500 kbps` → до `1080p` · `1000–2500 kbps` → `720p` · `< 1000 kbps` → `480p` (`30 fps`).
  - Предупреждение при низком битрейте (`< 450 kbps`).
- **Удобный UX:** прогресс с `ETA` и скоростью, сохранение рядом с исходником в один клик, кнопка `Открыть в папке` и **переключатель языка `RU / EN`**.

## Скачать

Готовые сборки доступны на странице [Releases](https://github.com/pirotehnikng-cloud/Klipz/releases):
- **Windows (x64):** `.exe` (NSIS), `.msi` и портативный архив `Klipz-portable-win-x64.zip`
- **macOS (Apple Silicon & Intel):** `.dmg`
- **Linux (x64):** `.AppImage` и `.deb`

## Стек

- **Backend & Shell:** `Rust` + `Tauri v2`
- **Frontend:** `React 19` + `TypeScript` + `Tailwind CSS v4` + `Vite`
- **Видеодвижок:** `ffmpeg` + `ffprobe` (Tauri Sidecar)

## Сборка из исходников

Требуются **Node.js (v20+)**, **Rust** и **Tauri CLI**.

```bash
git clone https://github.com/pirotehnikng-cloud/Klipz.git
cd Klipz
npm install
```

Поместите бинарники `ffmpeg` и `ffprobe` с суффиксом целевой платформы в `src-tauri/binaries/`, после чего:

```bash
npm run tauri dev    # Разработка
npm run tauri build  # Релизная сборка
```

Автоматическая сборка под Windows, macOS (arm64 / x86_64) и Linux настроена в [`.github/workflows/build.yml`](./.github/workflows/build.yml).

## Лицензия

Проект распространяется под лицензией [GPL-3.0](./LICENSE).
