<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="Klipz logo" />
  <h1>Klipz</h1>
  <p><strong>Компактный десктопный комбайн для видео, записи экрана и картинок на Rust + Tauri v2 + FFmpeg.</strong></p>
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
    <strong>Русский</strong> · <a href="./README.en.md">English</a>
    &nbsp;|&nbsp;
    <a href="https://github.com/pirotehnikng-cloud/Klipz/releases"><strong>Скачать</strong></a>
    ·
    <a href="https://github.com/pirotehnikng-cloud/Klipz/actions"><strong>CI</strong></a>
    ·
    <a href="./SPEC.md"><strong>SPEC.md</strong></a>
  </p>
</div>

---

## Возможности (v0.8.0)

| Раздел | Что умеет Klipz |
| :--- | :--- |
| **Сжатие под размер** | Точное попадание в `10 / 25 / 50 МБ` или свой лимит (`2-pass` / `1-pass`), авто-понижение `1080p → 720p → 480p`, GPU (`NVENC`, `AMF`, `QSV`, `VideoToolbox`). |
| **Обрезка и форматы** | Мгновенная обрезка (`-c copy`), конвертация (`MP4`, `AVI`, `MKV`, `MOV`, `WebM`, `MP3`, `M4A`), поворот (`90°/180°/270°`), скорость (`0.5x–2x`). |
| **Кроп и Блюр видео** | Интерактивный кроп прямо по кадру (`16:9`, `9:16`, `1:1`, свободный) и размытие конфиденциальных областей (`boxblur`). |
| **Кружки и GIF** | Квадратный кроп `640×640` (`30 fps`) для Telegram-кружков и оптимизированный `.gif` (`palettegen`/`paletteuse`). |
| **Очередь и склейка** | Пакетное сжатие, конвертация, очистка метаданных и **склейка нескольких клипов** в один MP4 с изменением порядка. |
| **Метаданные** | Просмотр всех скрытых тегов и глав («Что внутри?») + мгновенная очистка без перекодирования (`-map_metadata -1`). |
| **Запись экрана** | Весь экран или перетаскиваемая область (поддержка 2+ мониторов), нативная рамка (`WDA_EXCLUDEFROMCAPTURE`), микрофон + **системный звук Windows (WASAPI)**, хоткей `Ctrl+Shift+R`, трей и авто-сворачивание. |
| **Картинки** | Просмотр, **редактор аннотаций** (стрелка, рамка, блюр, кроп) и пакетная конвертация (`JPG`, `PNG`, `WebP`, `AVIF`, `BMP`) с удалением EXIF/GPS. |
| **Десктоп-UX** | «Открыть с помощью Klipz», копирование готового файла в буфер (`Ctrl+V` в мессенджеры), сравнение **До / После**, авто-очистка `Temp`, `RU / EN`, проверка обновлений. |

## Скачать

Готовые сборки доступны на странице [Releases](https://github.com/pirotehnikng-cloud/Klipz/releases):
- **Windows (x64):** `.exe` (NSIS), `.msi` и портативный архив `Klipz-portable-win-x64.zip`
- **macOS (Apple Silicon & Intel):** `.dmg` (`aarch64` / `x64`)
- **Linux (x64):** `.AppImage` и `.deb`

## Стек

- **Backend & Shell:** `Rust` + `Tauri v2` (`tray-icon`, `global-shortcut`, `dialog`, `opener`, `shell`, `cpal` WASAPI)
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

Автоматическая сборка под Windows, macOS (`arm64` / `x86_64`) и Linux настроена в [`.github/workflows/build.yml`](./.github/workflows/build.yml).

## Лицензия

Проект распространяется под лицензией [GPL-3.0](./LICENSE).
