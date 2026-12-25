<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="Klipz logo" />
  <h1>Klipz</h1>
  <p><strong>Compact desktop video trimmer, screen recorder, format converter & image tool.</strong><br/>Компактный комбайн для видео, записи экрана и картинок на <strong>Rust + Tauri v2 + FFmpeg</strong>.</p>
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

## Возможности (v0.7.0)

### Видео и аудио
- **Drag & Drop** (1 видео → редактор, несколько видео → пакетная очередь, картинки → конвертер) — 100% локально, без облаков.
- **6 режимов обработки:**
  - **Сжать:** точное попадание в `10 / 25 / 50 МБ` или свой лимит (`2-pass` / `1-pass`), авто-понижение `1080p → 720p → 480p`.
  - **Обрезать (`-c copy`):** мгновенная нарезка без потери качества.
  - **Конвертер форматов:** перекодирование в `MP4`, `AVI`, `MKV`, `MOV`, `WebM` или извлечение аудио в `MP3` / `M4A`.
  - **Кружок Telegram (`1:1`):** квадратный кроп `640×640`, `30 fps` под лимит размера.
  - **GIF:** оптимизированный `.gif` (`12 fps`, палитра `palettegen`/`paletteuse`).
  - **Метаданные (`-c copy`):** мгновенная очистка GPS, модели устройства, тегов и глав без перекодирования.
- **Пакетная очередь (`Queue`):** сжатие, конвертация или очистка метаданных сразу для десятков файлов.
- **Инструменты:** поворот (`90° / 180° / 270°`), скорость (`0.5x – 2x`), сравнение **«До / После»**, копирование готового файла в буфер (`Ctrl+V` в мессенджеры), аппаратное ускорение (`NVENC`, `AMF`, `QSV`, `VideoToolbox`).

### Запись экрана
- **Весь экран или произвольная область:** выбор монитора (поддержка 2+ экранов), перетаскивание и ресайз рамки по скриншоту рабочего стола, нативная рамка `3 px` (невидимая для захвата через `WDA_EXCLUDEFROMCAPTURE` на Windows).
- **Звук:** выбор микрофона + **системный звук на Windows (`WASAPI loopback`)**.
- **Авто-сворачивание и хоткей `Ctrl+Shift+R`** для старта/остановки из любого окна + авто-очистка временных файлов при выходе.

### Картинки
- **Просмотр и конвертация (`PNG`, `JPG`, `WebP`, `AVIF`, `BMP`)**: одиночная и пакетная обработка, настройка качества, ресайз по ширине и удаление EXIF/GPS-метаданных.

### Интерфейс
- Переключатель языка **`RU / EN`** и встроенное уведомление о новых релизах на GitHub.

## Скачать

Готовые сборки доступны на странице [Releases](https://github.com/pirotehnikng-cloud/Klipz/releases):
- **Windows (x64):** `.exe` (NSIS), `.msi` и портативный архив `Klipz-portable-win-x64.zip`
- **macOS (Apple Silicon & Intel):** `.dmg`
- **Linux (x64):** `.AppImage` и `.deb`

## Стек

- **Backend & Shell:** `Rust` + `Tauri v2` (`global-shortcut`, `dialog`, `opener`, `shell`, `cpal` WASAPI)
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
