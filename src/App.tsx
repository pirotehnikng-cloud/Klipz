import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getVersion } from "@tauri-apps/api/app";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { register, unregister } from "@tauri-apps/plugin-global-shortcut";
import {
  AlertTriangle,
  ArrowUpCircle,
  Camera,
  Check,
  CheckCircle2,
  Circle,
  Columns2,
  Copy,
  Cpu,
  Crop,
  Film,
  FolderOpen,
  Gauge,
  Image as ImageIcon,
  Languages,
  Layers,
  Mic,
  Monitor,
  Minimize2,
  RefreshCw,
  Repeat,
  RotateCw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import BeforeAfterModal from "./BeforeAfterModal";
import ImageWorkspace, { ImageItem } from "./ImageWorkspace";
import BatchQueue, { BatchVideoItem } from "./BatchQueue";
import VideoOverlayEditor, { NormRect } from "./VideoOverlayEditor";

type Workspace = "video" | "batch" | "images";
type Mode = "compress" | "copy" | "convert" | "note" | "gif" | "clean_meta";
type Lang = "ru" | "en";

const CONVERT_FORMATS = ["mp4", "avi", "mkv", "mov", "webm", "mp3", "m4a"] as const;
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "avif", "tiff"]);
const VIDEO_EXTS = new Set(["mp4", "mov", "mkv", "avi", "webm", "m4v", "ts", "flv"]);

interface VideoMetadata {
  path: string;
  filename: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  size_bytes: number;
}

interface ProgressPayload {
  phase: number;
  total_phases: number;
  percent: number;
  speed?: string | null;
  eta_seconds?: number | null;
}

interface CompressResult {
  output_path: string;
  final_size_bytes: number;
  video_bitrate_kbps: number;
  target_height: number;
}

interface HwEncoderInfo {
  encoder: string;
  label: string;
}

interface CaptureRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface AudioDevice {
  id: string;
  label: string;
}

interface MonitorInfo {
  index: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scale_factor: number;
  is_primary: boolean;
}

interface CompareFrames {
  before_path: string;
  after_path: string;
}

interface MetadataTag {
  scope: string;
  key: string;
  value: string;
}

interface MetadataReport {
  filename: string;
  format_name: string;
  chapters_count: number;
  tags: MetadataTag[];
}

const I18N = {
  ru: {
    subtitle: "Видео, запись экрана и картинки",
    wsVideo: "Видео",
    wsBatch: "Очередь",
    wsImages: "Картинки",
    chooseAnother: "Другое видео",
    clearVideo: "Убрать видео",
    analyzing: "Анализирую видео...",
    dropHint: "Перетащите видео или картинку сюда",
    dropSub: "1 видео → редактор · несколько → очередь · картинки → конвертер",
    previewAlt: "Превью кадра",
    loadingPreview: "Загружаю превью-кадр...",
    unsupportedPlayer: "Формат не поддерживается встроенным плеером",
    previewFallback: "Превью-кадр (обработка работает штатно)",
    from: "От",
    to: "До",
    segment: "Отрезок",
    snapFrom: "Отсюда",
    snapTo: "Досюда",
    snapTitle: "Взять текущее время плеера",
    modeCompress: "Сжать",
    modeCopy: "Обрезать",
    modeConvert: "Формат",
    modeNote: "Кружок",
    modeGif: "GIF",
    modeCleanMeta: "Мета",
    copyHint: "Мгновенная нарезка без потери качества (-c copy).",
    convertHint: "Перекодирование в выбранный формат или извлечение аудио (MP3/M4A).",
    gifHint: "Оптимизированный GIF (12 fps, до 480p, палитра).",
    noteHint: "Квадратный кроп 640×640, 30 fps для Telegram-кружков.",
    cleanMetaHint:
      "Мгновенно удаляет все метаданные (GPS, устройство, теги, главы) без перекодирования.",
    targetSize: "Целевой размер файла",
    targetFormat: "Целевой формат",
    mb: "МБ",
    custom: "Свой",
    noAudio: "Без звука (больше битрейта картинке)",
    saveNext: "Сохранять рядом с исходником",
    stripMeta: "Удалять метаданные (GPS, устройство, теги)",
    hwAccel: "Аппаратное ускорение",
    rotate: "Поворот",
    speed: "Скорость",
    cropLabel: "Кроп",
    cropOff: "Выкл",
    cropCustom: "Свой",
    blurBtn: "Блюр области",
    blurClear: "Убрать блюр",
    inspectMeta: "Что внутри?",
    metaEmpty: "Скрытых тегов и глав не найдено.",
    metaFound: (n: number, ch: number) =>
      `Найдено тегов: ${n}${ch > 0 ? ` · глав: ${ch}` : ""}`,
    exact2Pass: "Точный (2-pass)",
    fast1Pass: "Быстрый (1-pass)",
    plan: "План кодирования:",
    lowBitrate:
      "Низкий битрейт: картинка может быть мыльной. Попробуйте обрезать короче или увеличить лимит МБ.",
    btnCompress: (mb: number) => `Сжать под ${mb} МБ`,
    btnCopy: "Обрезать мгновенно",
    btnConvert: (fmt: string) => `Конвертировать в ${fmt.toUpperCase()}`,
    btnNote: (mb: number) => `Сделать кружок (${mb} МБ)`,
    btnGif: "Создать GIF",
    btnCleanMeta: "Удалить метаданные",
    passOf: (p: number) => `Проход ${p} из 2`,
    processing: "Обработка...",
    cancel: "Отменить",
    doneSize: "Готово! Итоговый размер:",
    openFolder: "В папку",
    copyFile: "Копировать",
    copiedFile: "Скопировано",
    compareBtn: "До / После",
    compareTitle: "Сравнение кадра До и После",
    compareBefore: "Оригинал",
    compareAfter: "Результат",
    dialogVideo: "Видео",
    recBtn: "Запись",
    recFullScreen: "Весь экран",
    recRegion: "Область",
    recNoAudio: "Без микрофона",
    recSysAudio: "Звук системы",
    recMinimize: "Сворачивать",
    recStart: "Записать",
    recStop: "Стоп",
    recActive: "Запись",
    recOpening: "Сохраняю...",
    recClearRegion: "Сбросить область",
    recRefreshMic: "Обновить список микрофонов",
    recMonitor: "Монитор",
    recHotkeyHint: "Ctrl+Shift+R",
    updateAvailable: "Обновление",
  },
  en: {
    subtitle: "Video, screen recorder & images",
    wsVideo: "Video",
    wsBatch: "Queue",
    wsImages: "Images",
    chooseAnother: "Other video",
    clearVideo: "Close video",
    analyzing: "Analyzing video...",
    dropHint: "Drop video or image files here",
    dropSub: "1 video → editor · multiple → batch queue · images → converter",
    previewAlt: "Frame preview",
    loadingPreview: "Loading preview frame...",
    unsupportedPlayer: "Format is not supported by built-in player",
    previewFallback: "Preview frame (processing works normally)",
    from: "From",
    to: "To",
    segment: "Clip",
    snapFrom: "Here",
    snapTo: "Here",
    snapTitle: "Use current player timestamp",
    modeCompress: "Compress",
    modeCopy: "Trim",
    modeConvert: "Format",
    modeNote: "Circle",
    modeGif: "GIF",
    modeCleanMeta: "Meta",
    copyHint: "Instant lossless trim without re-encoding (-c copy).",
    convertHint: "Transcode to another format or extract audio (MP3/M4A).",
    gifHint: "Optimized GIF (12 fps, up to 480p, palettegen).",
    noteHint: "Square center crop 640×640, 30 fps for Telegram notes.",
    cleanMetaHint:
      "Instantly strips all metadata (GPS, device, tags, chapters) without re-encoding.",
    targetSize: "Target file size",
    targetFormat: "Target format",
    mb: "MB",
    custom: "Custom",
    noAudio: "Mute audio (more bitrate for video)",
    saveNext: "Save next to source file",
    stripMeta: "Strip metadata (GPS, device, tags)",
    hwAccel: "Hardware acceleration",
    rotate: "Rotate",
    speed: "Speed",
    cropLabel: "Crop",
    cropOff: "Off",
    cropCustom: "Custom",
    blurBtn: "Blur area",
    blurClear: "Clear blur",
    inspectMeta: "Inspect tags",
    metaEmpty: "No embedded tags or chapters found.",
    metaFound: (n: number, ch: number) =>
      `Found tags: ${n}${ch > 0 ? ` · chapters: ${ch}` : ""}`,
    exact2Pass: "Exact (2-pass)",
    fast1Pass: "Fast (1-pass)",
    plan: "Encoding plan:",
    lowBitrate:
      "Low bitrate: image may look soft. Try a shorter trim or higher MB limit.",
    btnCompress: (mb: number) => `Compress to ${mb} MB`,
    btnCopy: "Trim instantly",
    btnConvert: (fmt: string) => `Convert to ${fmt.toUpperCase()}`,
    btnNote: (mb: number) => `Create circle (${mb} MB)`,
    btnGif: "Create GIF",
    btnCleanMeta: "Strip metadata",
    passOf: (p: number) => `Pass ${p} of 2`,
    processing: "Processing...",
    cancel: "Cancel",
    doneSize: "Done! Final size:",
    openFolder: "Folder",
    copyFile: "Copy",
    copiedFile: "Copied",
    compareBtn: "Before / After",
    compareTitle: "Before / After Frame Comparison",
    compareBefore: "Original",
    compareAfter: "Result",
    dialogVideo: "Video",
    recBtn: "Record",
    recFullScreen: "Full Screen",
    recRegion: "Region",
    recNoAudio: "No mic",
    recSysAudio: "System audio",
    recMinimize: "Minimize",
    recStart: "Record",
    recStop: "Stop",
    recActive: "REC",
    recOpening: "Saving...",
    recClearRegion: "Clear region",
    recRefreshMic: "Refresh microphones",
    recMonitor: "Display",
    recHotkeyHint: "Ctrl+Shift+R",
    updateAvailable: "Update",
  },
} as const;

const PRESETS = [10, 25, 50];

function getExt(path: string): string {
  return path.split(".").pop()?.toLowerCase() ?? "";
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

function parseTimeInput(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return null;
  if (/^\d+(\.\d+)?$/.test(cleaned)) {
    const val = Number(cleaned);
    return Number.isFinite(val) ? val : null;
  }
  const parts = cleaned.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function formatEta(seconds: number, lang: Lang): string {
  const sUnit = lang === "ru" ? "с" : "s";
  const mUnit = lang === "ru" ? "м" : "m";
  if (seconds < 60) return `~${seconds}${sUnit}`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `~${mins}${mUnit} ${String(secs).padStart(2, "0")}${sUnit}`;
}

function formatMB(bytes: number, lang: Lang): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} ${I18N[lang].mb}`;
}

function isNewerVersion(remote: string, local: string): boolean {
  const r = remote.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
  const l = local.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    if ((r[i] ?? 0) > (l[i] ?? 0)) return true;
    if ((r[i] ?? 0) < (l[i] ?? 0)) return false;
  }
  return false;
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem("klipz_lang");
    return saved === "en" ? "en" : "ru";
  });
  const t = I18N[lang];

  const [workspace, setWorkspace] = useState<Workspace>("video");
  const [mode, setMode] = useState<Mode>("compress");
  const [video, setVideo] = useState<VideoMetadata | null>(null);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(0);
  const [startInput, setStartInput] = useState("00:00.0");
  const [endInput, setEndInput] = useState("00:00.0");
  const [targetSizeMb, setTargetSizeMb] = useState<number>(25);
  const [customSize, setCustomSize] = useState<string>("25");
  const [isCustom, setIsCustom] = useState(false);
  const [targetFormat, setTargetFormat] =
    useState<(typeof CONVERT_FORMATS)[number]>("mp4");
  const [rotate, setRotate] = useState<0 | 90 | 180 | 270>(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [cropRect, setCropRect] = useState<NormRect | null>(null);
  const [blurRect, setBlurRect] = useState<NormRect | null>(null);
  const [activeOverlayTool, setActiveOverlayTool] = useState<
    "crop" | "blur" | null
  >(null);
  const [metaReport, setMetaReport] = useState<MetadataReport | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [mute, setMute] = useState(false);
  const [twoPass, setTwoPass] = useState(true);
  const [saveNextToSource, setSaveNextToSource] = useState(true);
  const [stripMetadata, setStripMetadata] = useState(true);
  const [hwInfo, setHwInfo] = useState<HwEncoderInfo | null>(null);
  const [useHwAccel, setUseHwAccel] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingProbe, setLoadingProbe] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [progress, setProgress] = useState<ProgressPayload | null>(null);
  const [result, setResult] = useState<CompressResult | null>(null);
  const [copiedResult, setCopiedResult] = useState(false);
  const [compareFrames, setCompareFrames] = useState<CompareFrames | null>(null);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playerError, setPlayerError] = useState(false);
  const [previewFramePath, setPreviewFramePath] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  // Batch & Image queues
  const [batchItems, setBatchItems] = useState<BatchVideoItem[]>([]);
  const [imageItems, setImageItems] = useState<ImageItem[]>([]);

  // Update badge
  const [latestRelease, setLatestRelease] = useState<{
    tag: string;
    url: string;
  } | null>(null);

  // Screen recording state
  const [showRecorder, setShowRecorder] = useState(false);
  const [recording, setRecording] = useState(false);
  const [stoppingRec, setStoppingRec] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recFps, setRecFps] = useState<number>(30);
  const [recRegion, setRecRegion] = useState<CaptureRegion | null>(null);
  const [audioDevices, setAudioDevices] = useState<AudioDevice[]>([]);
  const [selectedAudioDevice, setSelectedAudioDevice] = useState<string>("");
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [selectedMonitorIdx, setSelectedMonitorIdx] = useState<number>(0);
  const [isWindows, setIsWindows] = useState(false);
  const [systemAudio, setSystemAudio] = useState(false);
  const [minimizeOnRecord, setMinimizeOnRecord] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const recRegionRef = useRef<CaptureRegion | null>(null);
  recRegionRef.current = recRegion;
  const recordingRef = useRef(recording);
  recordingRef.current = recording;
  const toggleRecordRef = useRef<() => void>(() => {});

  const toggleLang = () => {
    const next: Lang = lang === "ru" ? "en" : "ru";
    setLang(next);
    localStorage.setItem("klipz_lang", next);
  };

  const applyStartTime = (val: number, maxDur: number, currentEnd: number) => {
    const clamped = Math.max(0, Math.min(val, Math.min(maxDur, currentEnd - 0.5)));
    setStartTime(clamped);
    setStartInput(formatTime(clamped));
    if (videoRef.current && !playerError) videoRef.current.currentTime = clamped;
  };

  const applyEndTime = (val: number, maxDur: number, currentStart: number) => {
    const clamped = Math.min(maxDur, Math.max(val, currentStart + 0.5));
    setEndTime(clamped);
    setEndInput(formatTime(clamped));
    if (videoRef.current && !playerError) videoRef.current.currentTime = clamped;
  };

  const loadPreviewFrame = async (path: string, timeSeconds: number) => {
    setLoadingPreview(true);
    try {
      const framePath = await invoke<string>("extract_preview_frame", {
        path,
        timeSeconds,
      });
      setPreviewFramePath(framePath);
    } catch {
      setPreviewFramePath(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  const loadVideoFile = async (filePath: string) => {
    setError(null);
    setResult(null);
    setCompareFrames(null);
    setMetaReport(null);
    setCropRect(null);
    setBlurRect(null);
    setActiveOverlayTool(null);
    setPlayerError(false);
    setPreviewFramePath(null);
    setWorkspace("video");
    setLoadingProbe(true);
    try {
      const meta = await invoke<VideoMetadata>("probe_video", { path: filePath });
      setVideo(meta);
      setStartTime(0);
      setEndTime(meta.duration);
      setStartInput(formatTime(0));
      setEndInput(formatTime(meta.duration));
      setMute(!meta.has_audio);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoadingProbe(false);
    }
  };

  const addBatchVideos = async (paths: string[]) => {
    for (const p of paths) {
      try {
        const meta = await invoke<VideoMetadata>("probe_video", { path: p });
        setBatchItems((prev) =>
          prev.some((x) => x.path === meta.path)
            ? prev
            : [...prev, { ...meta, status: "pending" }]
        );
      } catch {
        // skip unsupported
      }
    }
  };

  const addImages = async (paths: string[]) => {
    for (const p of paths) {
      try {
        const meta = await invoke<{
          path: string;
          filename: string;
          width: number;
          height: number;
          size_bytes: number;
          codec: string;
        }>("probe_image", { path: p });
        setImageItems((prev) =>
          prev.some((x) => x.path === meta.path)
            ? prev
            : [...prev, { ...meta, status: "idle" }]
        );
      } catch {
        // skip unsupported
      }
    }
  };

  const handleDroppedPaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    const imgs = paths.filter((p) => IMAGE_EXTS.has(getExt(p)));
    const vids = paths.filter((p) => VIDEO_EXTS.has(getExt(p)));

    if (imgs.length > 0 && vids.length === 0) {
      setWorkspace("images");
      await addImages(imgs);
      return;
    }

    const targets = vids.length > 0 ? vids : paths;
    if (targets.length > 1 || workspace === "batch") {
      setWorkspace("batch");
      await addBatchVideos(targets);
    } else {
      await loadVideoFile(targets[0]);
    }
  };

  const handleClearVideo = () => {
    setVideo(null);
    setResult(null);
    setCompareFrames(null);
    setMetaReport(null);
    setCropRect(null);
    setBlurRect(null);
    setActiveOverlayTool(null);
    setError(null);
    setPlayerError(false);
    setPreviewFramePath(null);
    setProgress(null);
  };

  const refreshAudioDevices = async () => {
    setLoadingDevices(true);
    try {
      const list = await invoke<AudioDevice[]>("list_audio_devices");
      setAudioDevices(list);
    } catch {
      setAudioDevices([]);
    } finally {
      setLoadingDevices(false);
    }
  };

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (showRecorder && recRegion) {
      void invoke("preview_region_border", { region: recRegion }).catch(() => {});
    } else if (!recording) {
      void invoke("clear_region_border").catch(() => {});
    }
  }, [showRecorder, recRegion, recording]);

  useEffect(() => {
    let unlistenDrop: (() => void) | undefined;
    let unlistenProgress: (() => void) | undefined;
    let unlistenRegion: (() => void) | undefined;
    let unlistenRegionCancel: (() => void) | undefined;
    let unlistenRecErr: (() => void) | undefined;
    let unlistenTrayRec: (() => void) | undefined;

    invoke<string | null>("take_startup_file")
      .then((filePath) => {
        if (filePath) {
          void handleDroppedPaths([filePath]);
        }
      })
      .catch(() => {});

    invoke<HwEncoderInfo | null>("detect_hw_encoder")
      .then((info) => {
        if (info) setHwInfo(info);
      })
      .catch(() => {});

    invoke<boolean>("is_windows_platform")
      .then((flag) => setIsWindows(flag))
      .catch(() => {});

    void refreshAudioDevices();

    invoke<MonitorInfo[]>("list_monitors")
      .then((list) => {
        setMonitors(list);
        const primary = list.find((m) => m.is_primary) ?? list[0];
        if (primary) setSelectedMonitorIdx(primary.index);
      })
      .catch(() => {});

    // Check latest GitHub Release
    Promise.all([
      getVersion().catch(() => "0.7.0"),
      fetch("https://api.github.com/repos/pirotehnikng-cloud/Klipz/releases/latest")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([curVer, rel]) => {
      if (rel?.tag_name && isNewerVersion(rel.tag_name, curVer)) {
        setLatestRelease({
          tag: rel.tag_name,
          url:
            rel.html_url ||
            "https://github.com/pirotehnikng-cloud/Klipz/releases",
        });
      }
    });

    // Global shortcut Ctrl+Shift+R
    register("CommandOrControl+Shift+R", (ev) => {
      if (ev.state === "Pressed") {
        toggleRecordRef.current();
      }
    }).catch(() => {});

    listen<CaptureRegion>("region-selected", (event) => {
      setRecRegion(event.payload);
      setShowRecorder(true);
      void invoke("preview_region_border", { region: event.payload }).catch(
        () => {}
      );
    }).then((fn) => {
      unlistenRegion = fn;
    });

    listen("region-cancelled", () => {
      if (recRegionRef.current) {
        void invoke("preview_region_border", {
          region: recRegionRef.current,
        }).catch(() => {});
      }
    }).then((fn) => {
      unlistenRegionCancel = fn;
    });

    listen<string>("recording-error", (event) => {
      setRecording(false);
      setStoppingRec(false);
      setError(event.payload);
    }).then((fn) => {
      unlistenRecErr = fn;
    });

    listen("tray-toggle-record", () => {
      toggleRecordRef.current();
    }).then((fn) => {
      unlistenTrayRec = fn;
    });

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over") {
          setIsDragging(true);
        } else if (event.payload.type === "drop") {
          setIsDragging(false);
          const dropped = event.payload.paths ?? [];
          if (dropped.length > 0) {
            void handleDroppedPaths(dropped);
          }
        } else {
          setIsDragging(false);
        }
      })
      .then((fn) => {
        unlistenDrop = fn;
      });

    listen<ProgressPayload>("compression-progress", (event) => {
      setProgress(event.payload);
    }).then((fn) => {
      unlistenProgress = fn;
    });

    return () => {
      unlistenDrop?.();
      unlistenProgress?.();
      unlistenRegion?.();
      unlistenRegionCancel?.();
      unlistenRecErr?.();
      unlistenTrayRec?.();
      void unregister("CommandOrControl+Shift+R").catch(() => {});
    };
  }, []);

  const handleOpenRegionSelector = async () => {
    setError(null);
    try {
      await invoke("open_region_selector", {
        monitorIndex: selectedMonitorIdx,
        currentRegion: recRegion,
      });
    } catch (err) {
      setError(String(err));
    }
  };

  const handleStartRecording = async () => {
    setError(null);
    setRecSeconds(0);
    const activeMonitor =
      monitors.find((m) => m.index === selectedMonitorIdx) ?? null;
    try {
      await invoke<string>("start_recording", {
        options: {
          fps: recFps,
          region: recRegion,
          monitor: activeMonitor,
          audio_device: selectedAudioDevice || null,
          system_audio: systemAudio,
          minimize_on_record: minimizeOnRecord,
        },
      });
      setRecording(true);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleStopRecording = async () => {
    setStoppingRec(true);
    setError(null);
    try {
      const recordedPath = await invoke<string>("stop_recording");
      setRecording(false);
      setShowRecorder(false);
      await loadVideoFile(recordedPath);
    } catch (err) {
      setRecording(false);
      setError(String(err));
    } finally {
      setStoppingRec(false);
    }
  };

  toggleRecordRef.current = () => {
    if (recordingRef.current) {
      void handleStopRecording();
    } else {
      setShowRecorder(true);
      void handleStartRecording();
    }
  };

  const handleSelectFile = async () => {
    const selected = await open({
      multiple: true,
      filters: [
        {
          name: t.dialogVideo,
          extensions: ["mp4", "mov", "mkv", "avi", "webm", "m4v", "png", "jpg", "jpeg", "webp"],
        },
      ],
    });
    if (Array.isArray(selected) && selected.length > 0) {
      await handleDroppedPaths(selected);
    } else if (typeof selected === "string") {
      await handleDroppedPaths([selected]);
    }
  };

  const trimDuration = Math.max(0.5, (endTime - startTime) / playbackSpeed);

  const estimate = useMemo(() => {
    if (!video || mode !== "compress" && mode !== "note") return null;
    const targetKb = targetSizeMb * 8192;
    const totalKbps = (targetKb * 0.93) / trimDuration;
    const audioKbps = mute || !video.has_audio ? 0 : totalKbps > 1500 ? 128 : 96;
    const videoKbps = Math.max(120, Math.round(totalKbps - audioKbps));
    const maxHeight =
      mode === "note"
        ? 640
        : videoKbps > 2500
          ? Math.min(1080, video.height)
          : videoKbps >= 1000
            ? Math.min(720, video.height)
            : Math.min(480, video.height);
    const lowQualityWarning = videoKbps < 450;
    return { videoKbps, maxHeight, lowQualityWarning };
  }, [video, mode, targetSizeMb, trimDuration, mute]);

  const activeHwEncoder =
    hwInfo &&
    useHwAccel &&
    (mode === "note" ||
      (mode === "compress" && !twoPass) ||
      (mode === "convert" &&
        (targetFormat === "mp4" ||
          targetFormat === "mkv" ||
          targetFormat === "mov")))
      ? hwInfo.encoder
      : null;

  const handleStartCompression = async () => {
    if (!video) return;
    setError(null);
    setResult(null);
    setCompareFrames(null);

    let outputPath: string | null = null;
    if (saveNextToSource) {
      outputPath = await invoke<string>("resolve_output_next_to_source", {
        inputPath: video.path,
        targetSizeMb,
        mode,
        targetFormat: mode === "convert" ? targetFormat : null,
      });
    } else {
      const baseName = video.filename.replace(/\.[^.]+$/, "");
      const origExt =
        video.filename.split(".").pop()?.toLowerCase() || "mp4";
      const ext =
        mode === "gif"
          ? "gif"
          : mode === "clean_meta"
            ? origExt
            : mode === "convert"
              ? targetFormat
              : "mp4";
      const suffix =
        mode === "copy"
          ? "trim"
          : mode === "note"
            ? "circle"
            : mode === "gif"
              ? "clip"
              : mode === "clean_meta"
                ? "clean"
                : mode === "convert"
                  ? "conv"
                  : `${targetSizeMb}MB`;
      outputPath = await save({
        defaultPath: `${baseName}_klipz_${suffix}.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
    }

    if (!outputPath) return;

    const isTwoPass = mode === "compress" && twoPass && !activeHwEncoder;
    setCompressing(true);
    setProgress({
      phase: 1,
      total_phases: isTwoPass ? 2 : 1,
      percent: 0,
      speed: null,
      eta_seconds: null,
    });

    try {
      const res = await invoke<CompressResult>("compress_video", {
        options: {
          input_path: video.path,
          output_path: outputPath,
          start_time: mode === "clean_meta" ? 0 : startTime,
          end_time: mode === "clean_meta" ? video.duration : endTime,
          target_size_mb: targetSizeMb,
          mute,
          two_pass: isTwoPass,
          has_audio: video.has_audio,
          src_width: video.width,
          src_height: video.height,
          src_fps: video.fps,
          mode,
          hw_encoder: activeHwEncoder,
          strip_metadata: stripMetadata,
          rotate,
          speed: playbackSpeed,
          target_format: mode === "convert" ? targetFormat : null,
          crop_rect: cropRect,
          blur_rect: blurRect,
        },
      });
      setResult(res);
    } catch (err) {
      setError(String(err));
    } finally {
      setCompressing(false);
    }
  };

  const handleCancel = async () => {
    await invoke("cancel_compression");
  };

  const handleCopyResult = async () => {
    if (!result) return;
    try {
      await invoke("copy_file_to_clipboard", { path: result.output_path });
      setCopiedResult(true);
      window.setTimeout(() => setCopiedResult(false), 2000);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleOpenCompare = async () => {
    if (!video || !result) return;
    setLoadingCompare(true);
    try {
      const midOriginal = startTime + (endTime - startTime) * 0.5;
      const midAfter = ((endTime - startTime) * 0.5) / playbackSpeed;
      const frames = await invoke<CompareFrames>("extract_compare_frames", {
        beforePath: video.path,
        afterPath: result.output_path,
        beforeTime: midOriginal,
        afterTime: midAfter,
      });
      setCompareFrames(frames);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoadingCompare(false);
    }
  };

  const overallPercent = useMemo(() => {
    if (!progress) return 0;
    if (progress.total_phases === 2) {
      return progress.phase === 1
        ? progress.percent * 0.35
        : 35 + progress.percent * 0.65;
    }
    return progress.percent;
  }, [progress]);

  const primaryButtonText =
    mode === "copy"
      ? t.btnCopy
      : mode === "convert"
        ? t.btnConvert(targetFormat)
        : mode === "note"
          ? t.btnNote(targetSizeMb)
          : mode === "gif"
            ? t.btnGif
            : mode === "clean_meta"
              ? t.btnCleanMeta
              : t.btnCompress(targetSizeMb);

  const applyCropPreset = (preset: "off" | "16:9" | "9:16" | "1:1" | "custom") => {
    if (preset === "off") {
      setCropRect(null);
      if (activeOverlayTool === "crop") setActiveOverlayTool(null);
      return;
    }
    setActiveOverlayTool("crop");
    if (preset === "custom") {
      setCropRect({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
      return;
    }
    if (!video || video.width === 0 || video.height === 0) {
      setCropRect({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
      return;
    }
    const targetAspect =
      preset === "16:9" ? 16 / 9 : preset === "9:16" ? 9 / 16 : 1;
    const srcAspect = video.width / video.height;
    let w = 1;
    let h = 1;
    if (srcAspect > targetAspect) {
      w = targetAspect / srcAspect;
      h = 0.92;
      w = Math.min(1, w * 0.92);
    } else {
      h = srcAspect / targetAspect;
      w = 0.92;
      h = Math.min(1, h * 0.92);
    }
    setCropRect({
      x: (1 - w) / 2,
      y: (1 - h) / 2,
      w,
      h,
    });
  };

  const handleInspectMetadata = async () => {
    if (!video) return;
    setLoadingMeta(true);
    try {
      const rep = await invoke<MetadataReport>("inspect_metadata", {
        path: video.path,
      });
      setMetaReport(rep);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoadingMeta(false);
    }
  };

  const canCompare =
    result &&
    mode !== "clean_meta" &&
    mode !== "copy" &&
    targetFormat !== "mp3" &&
    targetFormat !== "m4a";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Header */}
      <header className="border-b border-zinc-800/80 px-5 py-3 flex items-center justify-between gap-3 bg-zinc-950/80 backdrop-blur flex-wrap">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Scissors className="w-4 h-4 text-zinc-950 stroke-[2.5]" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight leading-none">
                Klipz
              </h1>
              <p className="text-[11px] text-zinc-400 mt-0.5">{t.subtitle}</p>
            </div>
          </div>

          {/* Workspace switcher */}
          <div className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-xl p-1 text-xs ml-2">
            {(
              [
                { id: "video", label: t.wsVideo, icon: Film },
                {
                  id: "batch",
                  label:
                    batchItems.length > 0
                      ? `${t.wsBatch} (${batchItems.length})`
                      : t.wsBatch,
                  icon: Layers,
                },
                {
                  id: "images",
                  label:
                    imageItems.length > 0
                      ? `${t.wsImages} (${imageItems.length})`
                      : t.wsImages,
                  icon: ImageIcon,
                },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setWorkspace(id)}
                className={`px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition cursor-pointer ${
                  workspace === id
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {latestRelease && (
            <button
              onClick={() => void openUrl(latestRelease.url)}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 transition cursor-pointer flex items-center gap-1.5"
            >
              <ArrowUpCircle className="w-3.5 h-3.5" />
              {t.updateAvailable} {latestRelease.tag}
            </button>
          )}

          <button
            onClick={() => setShowRecorder((v) => !v)}
            disabled={compressing}
            title={t.recHotkeyHint}
            className={`text-xs px-2.5 py-1.5 rounded-lg border transition cursor-pointer flex items-center gap-1.5 disabled:opacity-40 ${
              recording
                ? "bg-red-500/20 border-red-500/60 text-red-300"
                : showRecorder
                  ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                  : "bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300"
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            {recording
              ? `${t.recActive} · ${formatTime(recSeconds).slice(0, -2)}`
              : t.recBtn}
          </button>

          <button
            onClick={toggleLang}
            className="text-xs px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition cursor-pointer flex items-center gap-1.5"
            title="Switch language"
          >
            <Languages className="w-3.5 h-3.5 text-emerald-400" />
            {lang.toUpperCase()}
          </button>

          {workspace === "video" && video && (
            <>
              <button
                onClick={handleSelectFile}
                disabled={compressing}
                className="text-xs px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition cursor-pointer disabled:opacity-40"
              >
                {t.chooseAnother}
              </button>
              <button
                onClick={handleClearVideo}
                disabled={compressing}
                title={t.clearVideo}
                className="text-xs p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-200 transition cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-6 flex flex-col gap-5 max-w-5xl w-full mx-auto">
        {showRecorder && (
          <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-lg">
            <div className="flex flex-wrap items-center gap-2">
              {monitors.length > 1 && (
                <div className="flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1 text-xs">
                  <Monitor className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <select
                    disabled={recording}
                    value={selectedMonitorIdx}
                    onChange={(e) => {
                      setSelectedMonitorIdx(Number(e.target.value));
                      setRecRegion(null);
                    }}
                    className="bg-transparent text-zinc-200 focus:outline-none text-xs cursor-pointer"
                  >
                    {monitors.map((m) => (
                      <option
                        key={m.index}
                        value={m.index}
                        className="bg-zinc-950"
                      >
                        {t.recMonitor} {m.index + 1} ({m.width}×{m.height})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="button"
                disabled={recording}
                onClick={() => setRecRegion(null)}
                className={`text-xs px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  !recRegion
                    ? "bg-emerald-500/20 border-emerald-500/60 text-emerald-300"
                    : "bg-zinc-950 border-zinc-800 text-zinc-400"
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                {t.recFullScreen}
              </button>

              <button
                type="button"
                disabled={recording}
                onClick={() => void handleOpenRegionSelector()}
                className={`text-xs px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  recRegion
                    ? "bg-emerald-500/20 border-emerald-500/60 text-emerald-300"
                    : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                }`}
              >
                <Crop className="w-3.5 h-3.5" />
                {recRegion
                  ? `${recRegion.width}×${recRegion.height}`
                  : t.recRegion}
              </button>

              {recRegion && !recording && (
                <button
                  type="button"
                  onClick={() => setRecRegion(null)}
                  title={t.recClearRegion}
                  className="text-zinc-500 hover:text-zinc-300 p-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              <div className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded-lg p-0.5 text-[11px]">
                {[30, 60].map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    disabled={recording}
                    onClick={() => setRecFps(fps)}
                    className={`px-2 py-1 rounded cursor-pointer disabled:opacity-40 ${
                      recFps === fps
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    {fps} fps
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1 text-xs">
                <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <select
                  disabled={recording}
                  value={selectedAudioDevice}
                  onChange={(e) => setSelectedAudioDevice(e.target.value)}
                  className="bg-transparent text-zinc-200 focus:outline-none max-w-[150px] text-xs cursor-pointer"
                >
                  <option value="" className="bg-zinc-950">
                    {t.recNoAudio}
                  </option>
                  {audioDevices.map((d) => (
                    <option key={d.id} value={d.id} className="bg-zinc-950">
                      {d.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={recording || loadingDevices}
                  onClick={() => void refreshAudioDevices()}
                  title={t.recRefreshMic}
                  className="text-zinc-500 hover:text-zinc-200 cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${loadingDevices ? "animate-spin" : ""}`}
                  />
                </button>
              </div>

              {isWindows && (
                <button
                  type="button"
                  disabled={recording}
                  onClick={() => setSystemAudio((v) => !v)}
                  className={`text-xs px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                    systemAudio
                      ? "bg-emerald-500/20 border-emerald-500/60 text-emerald-300"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400"
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  {t.recSysAudio}
                </button>
              )}

              <button
                type="button"
                disabled={recording}
                onClick={() => setMinimizeOnRecord((v) => !v)}
                className={`text-xs px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  minimizeOnRecord
                    ? "bg-emerald-500/20 border-emerald-500/60 text-emerald-300"
                    : "bg-zinc-950 border-zinc-800 text-zinc-400"
                }`}
              >
                <Minimize2 className="w-3.5 h-3.5" />
                {t.recMinimize}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-zinc-500 hidden sm:inline">
                {t.recHotkeyHint}
              </span>
              {!recording ? (
                <button
                  type="button"
                  onClick={() => void handleStartRecording()}
                  className="px-3.5 py-1.5 rounded-lg bg-red-500 hover:bg-red-400 text-white font-medium text-xs flex items-center gap-1.5 cursor-pointer shadow shadow-red-500/20"
                >
                  <span className="w-2 h-2 rounded-full bg-white" />
                  {t.recStart}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={stoppingRec}
                  onClick={() => void handleStopRecording()}
                  className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-medium text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Square className="w-3 h-3 fill-white" />
                  {stoppingRec
                    ? t.recOpening
                    : `${t.recStop} (${formatTime(recSeconds).slice(0, -2)})`}
                </button>
              )}
            </div>
          </div>
        )}

        {workspace === "batch" ? (
          <BatchQueue
            lang={lang}
            items={batchItems}
            onAddFiles={(paths) => void addBatchVideos(paths)}
            onRemoveItem={(p) =>
              setBatchItems((prev) => prev.filter((x) => x.path !== p))
            }
            onMoveItem={(idx, delta) =>
              setBatchItems((prev) => {
                const next = [...prev];
                const target = idx + delta;
                if (target < 0 || target >= next.length) return prev;
                [next[idx], next[target]] = [next[target], next[idx]];
                return next;
              })
            }
            onClearAll={() => setBatchItems([])}
            onUpdateItem={(p, patch) =>
              setBatchItems((prev) =>
                prev.map((x) => (x.path === p ? { ...x, ...patch } : x))
              )
            }
          />
        ) : workspace === "images" ? (
          <ImageWorkspace
            lang={lang}
            items={imageItems}
            onAddFiles={(paths) => void addImages(paths)}
            onRemoveItem={(p) =>
              setImageItems((prev) => prev.filter((x) => x.path !== p))
            }
            onClearAll={() => setImageItems([])}
            onUpdateItem={(p, patch) =>
              setImageItems((prev) =>
                prev.map((x) => (x.path === p ? { ...x, ...patch } : x))
              )
            }
          />
        ) : !video ? (
          <div
            onClick={handleSelectFile}
            className={`flex-1 min-h-[380px] rounded-2xl border-2 border-dashed transition flex flex-col items-center justify-center gap-4 cursor-pointer p-8 ${
              isDragging
                ? "border-emerald-400 bg-emerald-500/10"
                : "border-zinc-800 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900/70"
            }`}
          >
            <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-emerald-400">
              <Upload className="w-7 h-7" />
            </div>
            <div className="text-center">
              <p className="text-base font-medium text-zinc-200">
                {loadingProbe ? t.analyzing : t.dropHint}
              </p>
              <p className="text-xs text-zinc-500 mt-1.5">{t.dropSub}</p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Player + Timeline */}
            <div className="lg:col-span-7 flex flex-col gap-3">
              <div className="rounded-xl overflow-hidden bg-black border border-zinc-800 aspect-video flex items-center justify-center relative">
                {!playerError ? (
                  <video
                    ref={videoRef}
                    src={convertFileSrc(video.path)}
                    controls
                    muted={mute}
                    onError={() => {
                      setPlayerError(true);
                      void loadPreviewFrame(video.path, startTime);
                    }}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-950 relative">
                    {previewFramePath ? (
                      <img
                        src={convertFileSrc(previewFramePath)}
                        alt={t.previewAlt}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-zinc-500 text-xs">
                        <Film className="w-8 h-8" />
                        <span>
                          {loadingPreview ? t.loadingPreview : t.unsupportedPlayer}
                        </span>
                      </div>
                    )}
                    <div className="absolute bottom-2 inset-x-2 flex items-center justify-between gap-2 bg-zinc-950/85 backdrop-blur border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-300">
                      <span>{t.previewFallback}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void loadPreviewFrame(video.path, startTime)}
                          className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 cursor-pointer"
                        >
                          <Camera className="w-3 h-3" />
                          {t.from}
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadPreviewFrame(video.path, endTime)}
                          className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 cursor-pointer"
                        >
                          <Camera className="w-3 h-3" />
                          {t.to}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {mode !== "copy" && mode !== "clean_meta" && (
                  <VideoOverlayEditor
                    srcWidth={video.width}
                    srcHeight={video.height}
                    cropRect={cropRect}
                    blurRect={blurRect}
                    activeTool={activeOverlayTool}
                    onChangeCrop={setCropRect}
                    onChangeBlur={setBlurRect}
                  />
                )}
              </div>

              {/* Trim Timeline */}
              <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-zinc-400 flex items-center gap-1.5 truncate">
                    <Film className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">
                      {video.filename} ({formatMB(video.size_bytes, lang)})
                    </span>
                  </span>
                  <span className="font-mono text-emerald-400 shrink-0">
                    {t.segment}: {formatTime(trimDuration)}
                  </span>
                </div>

                {/* Dual range slider */}
                <div className="relative h-7 flex items-center">
                  <div className="absolute inset-x-0 h-2 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500/40"
                      style={{
                        marginLeft: `${(startTime / video.duration) * 100}%`,
                        width: `${((endTime - startTime) / video.duration) * 100}%`,
                      }}
                    />
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={video.duration}
                    step={0.1}
                    value={startTime}
                    disabled={compressing}
                    onChange={(e) =>
                      applyStartTime(Number(e.target.value), video.duration, endTime)
                    }
                    className="trim-slider absolute inset-x-0 w-full z-10"
                  />
                  <input
                    type="range"
                    min={0}
                    max={video.duration}
                    step={0.1}
                    value={endTime}
                    disabled={compressing}
                    onChange={(e) =>
                      applyEndTime(Number(e.target.value), video.duration, startTime)
                    }
                    className="trim-slider absolute inset-x-0 w-full z-20"
                  />
                </div>

                {/* Exact timestamp inputs + snap buttons */}
                <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                  <div className="flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1">
                    <span className="text-zinc-500 shrink-0">{t.from}:</span>
                    <input
                      type="text"
                      disabled={compressing}
                      value={startInput}
                      onChange={(e) => setStartInput(e.target.value)}
                      onBlur={() => {
                        const parsed = parseTimeInput(startInput);
                        if (parsed !== null) {
                          applyStartTime(parsed, video.duration, endTime);
                        } else {
                          setStartInput(formatTime(startTime));
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const parsed = parseTimeInput(startInput);
                          if (parsed !== null) {
                            applyStartTime(parsed, video.duration, endTime);
                          } else {
                            setStartInput(formatTime(startTime));
                          }
                        }
                      }}
                      className="w-full bg-transparent font-mono text-zinc-200 focus:outline-none"
                    />
                    {!playerError && (
                      <button
                        type="button"
                        disabled={compressing}
                        onClick={() => {
                          const val = videoRef.current?.currentTime ?? startTime;
                          applyStartTime(val, video.duration, endTime);
                        }}
                        title={t.snapTitle}
                        className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 shrink-0 cursor-pointer"
                      >
                        {t.snapFrom}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1">
                    <span className="text-zinc-500 shrink-0">{t.to}:</span>
                    <input
                      type="text"
                      disabled={compressing}
                      value={endInput}
                      onChange={(e) => setEndInput(e.target.value)}
                      onBlur={() => {
                        const parsed = parseTimeInput(endInput);
                        if (parsed !== null) {
                          applyEndTime(parsed, video.duration, startTime);
                        } else {
                          setEndInput(formatTime(endTime));
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const parsed = parseTimeInput(endInput);
                          if (parsed !== null) {
                            applyEndTime(parsed, video.duration, startTime);
                          } else {
                            setEndInput(formatTime(endTime));
                          }
                        }
                      }}
                      className="w-full bg-transparent font-mono text-zinc-200 focus:outline-none"
                    />
                    {!playerError && (
                      <button
                        type="button"
                        disabled={compressing}
                        onClick={() => {
                          const val = videoRef.current?.currentTime ?? endTime;
                          applyEndTime(val, video.duration, startTime);
                        }}
                        title={t.snapTitle}
                        className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 shrink-0 cursor-pointer"
                      >
                        {t.snapTo}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Mode selector, presets & controls */}
            <div className="lg:col-span-5 flex flex-col gap-4">
              <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-4 flex flex-col gap-4">
                {/* Mode Tabs */}
                <div className="grid grid-cols-6 gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800">
                  {(
                    [
                      { id: "compress", label: t.modeCompress, icon: Sparkles },
                      { id: "copy", label: t.modeCopy, icon: Scissors },
                      { id: "convert", label: t.modeConvert, icon: Repeat },
                      { id: "note", label: t.modeNote, icon: Circle },
                      { id: "gif", label: t.modeGif, icon: ImageIcon },
                      { id: "clean_meta", label: t.modeCleanMeta, icon: ShieldCheck },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      disabled={compressing}
                      onClick={() => setMode(id)}
                      className={`py-1.5 px-1 rounded-lg text-[10px] font-medium flex flex-col items-center gap-1 transition cursor-pointer ${
                        mode === id
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                          : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>

                {mode === "copy" && (
                  <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
                    {t.copyHint}
                  </p>
                )}
                {mode === "convert" && (
                  <div>
                    <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2 mb-3">
                      {t.convertHint}
                    </p>
                    <label className="text-xs font-medium text-zinc-300 block mb-2">
                      {t.targetFormat}
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {CONVERT_FORMATS.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          disabled={compressing}
                          onClick={() => setTargetFormat(fmt)}
                          className={`py-1.5 rounded-lg text-xs font-semibold uppercase border transition cursor-pointer ${
                            targetFormat === fmt
                              ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                              : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {mode === "gif" && (
                  <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
                    {t.gifHint}
                  </p>
                )}
                {mode === "note" && (
                  <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
                    {t.noteHint}
                  </p>
                )}
                {mode === "clean_meta" && (
                  <div className="flex flex-col gap-2">
                    <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
                      {t.cleanMetaHint}
                    </p>
                    <button
                      type="button"
                      disabled={loadingMeta}
                      onClick={() => void handleInspectMetadata()}
                      className="text-xs px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 cursor-pointer transition"
                    >
                      {t.inspectMeta}
                    </button>
                    {metaReport && (
                      <div className="rounded-lg bg-zinc-950 border border-zinc-800 p-2.5 text-[11px] max-h-40 overflow-y-auto flex flex-col gap-1">
                        <div className="text-emerald-400 font-medium">
                          {metaReport.tags.length === 0 && metaReport.chapters_count === 0
                            ? t.metaEmpty
                            : t.metaFound(metaReport.tags.length, metaReport.chapters_count)}
                        </div>
                        {metaReport.tags.map((tag, i) => (
                          <div
                            key={`${tag.scope}-${tag.key}-${i}`}
                            className="flex justify-between gap-2 border-t border-zinc-900 pt-1 text-zinc-400"
                          >
                            <span className="font-mono text-zinc-300 shrink-0">
                              [{tag.scope}] {tag.key}
                            </span>
                            <span className="truncate text-right" title={tag.value}>
                              {tag.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Target size presets (for compress & note) */}
                {(mode === "compress" || mode === "note") && (
                  <div>
                    <label className="text-xs font-medium text-zinc-300 block mb-2">
                      {t.targetSize}
                    </label>
                    <div className="grid grid-cols-4 gap-2">
                      {PRESETS.map((mb) => (
                        <button
                          key={mb}
                          disabled={compressing}
                          onClick={() => {
                            setIsCustom(false);
                            setTargetSizeMb(mb);
                          }}
                          className={`py-2 rounded-lg text-xs font-medium border transition cursor-pointer ${
                            !isCustom && targetSizeMb === mb
                              ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                              : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                          }`}
                        >
                          {mb} {t.mb}
                        </button>
                      ))}
                      <button
                        disabled={compressing}
                        onClick={() => {
                          setIsCustom(true);
                          const parsed = Number(customSize);
                          if (parsed > 0) setTargetSizeMb(parsed);
                        }}
                        className={`py-2 rounded-lg text-xs font-medium border transition cursor-pointer ${
                          isCustom
                            ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                            : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                        }`}
                      >
                        {t.custom}
                      </button>
                    </div>

                    {isCustom && (
                      <div className="mt-2.5 flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          step={1}
                          disabled={compressing}
                          value={customSize}
                          onChange={(e) => {
                            setCustomSize(e.target.value);
                            const val = Number(e.target.value);
                            if (val >= 1) setTargetSizeMb(val);
                          }}
                          className="w-full px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                        />
                        <span className="text-xs text-zinc-400 shrink-0">{t.mb}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Rotate, Speed, Crop & Blur controls */}
                {mode !== "copy" &&
                  mode !== "clean_meta" &&
                  !(mode === "convert" && (targetFormat === "mp3" || targetFormat === "m4a")) && (
                    <div className="flex flex-col gap-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs">
                          <span className="flex items-center gap-1.5 text-zinc-400">
                            <RotateCw className="w-3.5 h-3.5 text-emerald-400" />
                            {t.rotate}
                          </span>
                          <select
                            disabled={compressing}
                            value={rotate}
                            onChange={(e) =>
                              setRotate(Number(e.target.value) as 0 | 90 | 180 | 270)
                            }
                            className="bg-transparent font-mono text-zinc-200 focus:outline-none cursor-pointer"
                          >
                            <option value={0} className="bg-zinc-950">
                              0°
                            </option>
                            <option value={90} className="bg-zinc-950">
                              90°
                            </option>
                            <option value={180} className="bg-zinc-950">
                              180°
                            </option>
                            <option value={270} className="bg-zinc-950">
                              270°
                            </option>
                          </select>
                        </div>

                        <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs">
                          <span className="flex items-center gap-1.5 text-zinc-400">
                            <Gauge className="w-3.5 h-3.5 text-emerald-400" />
                            {t.speed}
                          </span>
                          <select
                            disabled={compressing}
                            value={playbackSpeed}
                            onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                            className="bg-transparent font-mono text-zinc-200 focus:outline-none cursor-pointer"
                          >
                            <option value={0.5} className="bg-zinc-950">
                              0.5x
                            </option>
                            <option value={1} className="bg-zinc-950">
                              1.0x
                            </option>
                            <option value={1.5} className="bg-zinc-950">
                              1.5x
                            </option>
                            <option value={2} className="bg-zinc-950">
                              2.0x
                            </option>
                          </select>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-zinc-400 mr-1">
                          {t.cropLabel}:
                        </span>
                        {(
                          [
                            { id: "off", label: t.cropOff },
                            { id: "16:9", label: "16:9" },
                            { id: "9:16", label: "9:16" },
                            { id: "1:1", label: "1:1" },
                            { id: "custom", label: t.cropCustom },
                          ] as const
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            disabled={compressing}
                            onClick={() => applyCropPreset(p.id)}
                            className={`px-2 py-1 rounded text-[11px] border cursor-pointer ${
                              (p.id === "off" && !cropRect) ||
                              (p.id !== "off" && cropRect && activeOverlayTool === "crop")
                                ? "bg-emerald-500/15 border-emerald-500/60 text-emerald-300"
                                : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={compressing}
                          onClick={() => {
                            if (blurRect) {
                              setBlurRect(null);
                              if (activeOverlayTool === "blur")
                                setActiveOverlayTool(null);
                            } else {
                              setBlurRect({ x: 0.3, y: 0.35, w: 0.35, h: 0.18 });
                              setActiveOverlayTool("blur");
                            }
                          }}
                          className={`ml-auto px-2 py-1 rounded text-[11px] border cursor-pointer ${
                            blurRect
                              ? "bg-amber-500/20 border-amber-500/60 text-amber-300"
                              : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                          }`}
                        >
                          {blurRect ? t.blurClear : t.blurBtn}
                        </button>
                      </div>
                    </div>
                  )}

                {/* Options */}
                <div className="flex flex-col gap-2 pt-2 border-t border-zinc-800/80">
                  {mode !== "gif" &&
                    mode !== "clean_meta" &&
                    !(mode === "convert" && (targetFormat === "mp3" || targetFormat === "m4a")) && (
                      <button
                        type="button"
                        disabled={compressing || !video.has_audio}
                        onClick={() => setMute((m) => !m)}
                        className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer disabled:opacity-50"
                      >
                        <span className="flex items-center gap-2 text-zinc-300">
                          {mute ? (
                            <VolumeX className="w-4 h-4 text-zinc-500" />
                          ) : (
                            <Volume2 className="w-4 h-4 text-emerald-400" />
                          )}
                          {t.noAudio}
                        </span>
                        <span
                          className={`w-8 h-4 rounded-full transition relative shrink-0 ${
                            mute ? "bg-emerald-500" : "bg-zinc-700"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
                              mute ? "left-4.5" : "left-0.5"
                            }`}
                          />
                        </span>
                      </button>
                    )}

                  <button
                    type="button"
                    disabled={compressing}
                    onClick={() => setSaveNextToSource((v) => !v)}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2 text-zinc-300">
                      <FolderOpen className="w-4 h-4 text-emerald-400" />
                      {t.saveNext}
                    </span>
                    <span
                      className={`w-8 h-4 rounded-full transition relative shrink-0 ${
                        saveNextToSource ? "bg-emerald-500" : "bg-zinc-700"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
                          saveNextToSource ? "left-4.5" : "left-0.5"
                        }`}
                      />
                    </span>
                  </button>

                  {mode !== "gif" && mode !== "clean_meta" && (
                    <button
                      type="button"
                      disabled={compressing}
                      onClick={() => setStripMetadata((v) => !v)}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer disabled:opacity-50"
                    >
                      <span className="flex items-center gap-2 text-zinc-300">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        {t.stripMeta}
                      </span>
                      <span
                        className={`w-8 h-4 rounded-full transition relative shrink-0 ${
                          stripMetadata ? "bg-emerald-500" : "bg-zinc-700"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
                            stripMetadata ? "left-4.5" : "left-0.5"
                          }`}
                        />
                      </span>
                    </button>
                  )}

                  {mode === "compress" && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={compressing}
                        onClick={() => {
                          setTwoPass(true);
                          setUseHwAccel(false);
                        }}
                        className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-center gap-1.5 cursor-pointer transition ${
                          twoPass
                            ? "bg-emerald-500/15 border-emerald-500/70 text-emerald-300"
                            : "bg-zinc-950 border-zinc-800 text-zinc-400"
                        }`}
                      >
                        <Target className="w-3.5 h-3.5" />
                        {t.exact2Pass}
                      </button>
                      <button
                        type="button"
                        disabled={compressing}
                        onClick={() => setTwoPass(false)}
                        className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-center gap-1.5 cursor-pointer transition ${
                          !twoPass
                            ? "bg-emerald-500/15 border-emerald-500/70 text-emerald-300"
                            : "bg-zinc-950 border-zinc-800 text-zinc-400"
                        }`}
                      >
                        <Zap className="w-3.5 h-3.5" />
                        {t.fast1Pass}
                      </button>
                    </div>
                  )}

                  {hwInfo &&
                    (mode === "note" ||
                      (mode === "compress" && !twoPass) ||
                      (mode === "convert" &&
                        (targetFormat === "mp4" ||
                          targetFormat === "mkv" ||
                          targetFormat === "mov"))) && (
                      <button
                        type="button"
                        disabled={compressing}
                        onClick={() => setUseHwAccel((v) => !v)}
                        className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer disabled:opacity-50"
                      >
                        <span className="flex items-center gap-2 text-zinc-300">
                          <Cpu className="w-4 h-4 text-emerald-400" />
                          {t.hwAccel}: {hwInfo.label}
                        </span>
                        <span
                          className={`w-8 h-4 rounded-full transition relative shrink-0 ${
                            useHwAccel ? "bg-emerald-500" : "bg-zinc-700"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
                              useHwAccel ? "left-4.5" : "left-0.5"
                            }`}
                          />
                        </span>
                      </button>
                    )}
                </div>

                {/* Live estimate */}
                {estimate && (
                  <div className="flex flex-col gap-2">
                    <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-3 py-2 text-[11px] text-zinc-400 flex items-center justify-between">
                      <span>{t.plan}</span>
                      <span className="font-mono text-zinc-200">
                        ~{estimate.videoKbps} kbps · {estimate.maxHeight}p
                      </span>
                    </div>
                    {estimate.lowQualityWarning && (
                      <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 px-3 py-2 text-[11px] text-amber-300 flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{t.lowBitrate}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Action Button */}
                {!compressing ? (
                  <button
                    onClick={handleStartCompression}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-emerald-500/20"
                  >
                    <Sparkles className="w-4 h-4" />
                    {primaryButtonText}
                  </button>
                ) : (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs text-zinc-300 gap-2">
                      <span className="truncate">
                        {progress && progress.total_phases === 2
                          ? t.passOf(progress.phase)
                          : t.processing}
                        {progress?.speed ? ` (${progress.speed})` : ""}
                      </span>
                      <span className="font-mono shrink-0">
                        {Math.round(overallPercent)}%
                        {progress?.eta_seconds != null
                          ? ` · ${formatEta(progress.eta_seconds, lang)}`
                          : ""}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-150"
                        style={{ width: `${overallPercent}%` }}
                      />
                    </div>
                    <button
                      onClick={handleCancel}
                      className="mt-1 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" /> {t.cancel}
                    </button>
                  </div>
                )}
              </div>

              {/* Result Banner */}
              {result && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-4 flex flex-col gap-2.5">
                  <div className="flex items-center gap-2 text-emerald-300 text-sm font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    {t.doneSize} {formatMB(result.final_size_bytes, lang)}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => void revealItemInDir(result.output_path)}
                      className="py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-medium text-emerald-200 flex items-center justify-center gap-1.5 cursor-pointer transition"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {t.openFolder}
                    </button>
                    <button
                      onClick={() => void handleCopyResult()}
                      className="py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer transition"
                    >
                      {copiedResult ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedResult ? t.copiedFile : t.copyFile}
                    </button>
                  </div>
                  {canCompare && (
                    <button
                      disabled={loadingCompare}
                      onClick={() => void handleOpenCompare()}
                      className="w-full py-1.5 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-300 flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                    >
                      <Columns2 className="w-3.5 h-3.5 text-emerald-400" />
                      {t.compareBtn}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/40 px-4 py-3 text-xs text-red-300">
            {error}
          </div>
        )}
      </main>

      {compareFrames && (
        <BeforeAfterModal
          beforePath={compareFrames.before_path}
          afterPath={compareFrames.after_path}
          beforeLabel={t.compareBefore}
          afterLabel={t.compareAfter}
          title={t.compareTitle}
          onClose={() => setCompareFrames(null)}
        />
      )}
    </div>
  );
}
