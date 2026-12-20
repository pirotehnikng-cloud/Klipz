import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Circle,
  Cpu,
  Crop,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Languages,
  Mic,
  Monitor,
  RefreshCw,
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

type Mode = "compress" | "copy" | "note" | "gif" | "clean_meta";
type Lang = "ru" | "en";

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

const I18N = {
  ru: {
    subtitle: "Обрезка и сжатие точно под размер",
    chooseAnother: "Выбрать другое видео",
    clearVideo: "Убрать видео",
    analyzing: "Анализирую видео...",
    dropHint: "Перетащите видео сюда или нажмите для выбора",
    dropSub: "MP4, MOV, MKV, AVI, WebM — локально, без облака",
    previewAlt: "Превью кадра",
    loadingPreview: "Загружаю превью-кадр...",
    unsupportedPlayer: "Формат не поддерживается встроенным плеером",
    previewFallback: "Превью-кадр (сжатие работает штатно)",
    from: "От",
    to: "До",
    segment: "Отрезок",
    snapFrom: "Отсюда",
    snapTo: "Досюда",
    snapTitle: "Взять текущее время плеера",
    modeCompress: "Сжать",
    modeCopy: "Без перекод.",
    modeNote: "Кружок 1:1",
    modeGif: "GIF",
    modeCleanMeta: "Метаданные",
    copyHint: "Мгновенная нарезка без потери качества (-c copy).",
    gifHint: "Оптимизированный GIF (12 fps, до 480p, палитра).",
    noteHint: "Квадратный кроп 640×640, 30 fps для Telegram-кружков.",
    cleanMetaHint:
      "Мгновенно удаляет все метаданные (GPS, устройство, теги, главы) из всего файла без перекодирования и потери качества.",
    targetSize: "Целевой размер файла",
    mb: "МБ",
    custom: "Свой",
    noAudio: "Без звука (больше битрейта картинке)",
    saveNext: "Сохранять рядом с исходником",
    stripMeta: "Удалять метаданные (GPS, устройство, теги)",
    hwAccel: "Аппаратное ускорение",
    exact2Pass: "Точный (2-pass)",
    fast1Pass: "Быстрый (1-pass)",
    plan: "План кодирования:",
    lowBitrate:
      "Низкий битрейт: картинка может быть мыльной. Попробуйте обрезать короче или увеличить лимит МБ.",
    btnCompress: (mb: number) => `Сжать под ${mb} МБ`,
    btnCopy: "Обрезать мгновенно",
    btnNote: (mb: number) => `Сделать кружок (${mb} МБ)`,
    btnGif: "Создать GIF",
    btnCleanMeta: "Удалить метаданные",
    passOf: (p: number) => `Проход ${p} из 2`,
    processing: "Обработка...",
    cancel: "Отменить",
    doneSize: "Готово! Итоговый размер:",
    openFolder: "Открыть в папке",
    dialogVideo: "Видео",
    recBtn: "Запись экрана",
    recFullScreen: "Весь экран",
    recRegion: "Область",
    recNoAudio: "Без звука",
    recStart: "Начать запись",
    recStop: "Остановить",
    recActive: "Идёт запись",
    recOpening: "Открываю запись...",
    recClearRegion: "Сбросить область",
    recRefreshMic: "Обновить список микрофонов",
    recMonitor: "Монитор",
  },
  en: {
    subtitle: "Trim & compress to exact file size",
    chooseAnother: "Choose another video",
    clearVideo: "Close video",
    analyzing: "Analyzing video...",
    dropHint: "Drop a video here or click to browse",
    dropSub: "MP4, MOV, MKV, AVI, WebM — 100% local, no cloud",
    previewAlt: "Frame preview",
    loadingPreview: "Loading preview frame...",
    unsupportedPlayer: "Format is not supported by built-in player",
    previewFallback: "Preview frame (encoding works normally)",
    from: "From",
    to: "To",
    segment: "Clip",
    snapFrom: "Here",
    snapTo: "Here",
    snapTitle: "Use current player timestamp",
    modeCompress: "Compress",
    modeCopy: "Fast Trim",
    modeNote: "Circle 1:1",
    modeGif: "GIF",
    modeCleanMeta: "Metadata",
    copyHint: "Instant lossless trim without re-encoding (-c copy).",
    gifHint: "Optimized GIF (12 fps, up to 480p, palettegen).",
    noteHint: "Square center crop 640×640, 30 fps for Telegram notes.",
    cleanMetaHint:
      "Instantly strips all metadata (GPS, device, tags, chapters) from the entire file without re-encoding or quality loss.",
    targetSize: "Target file size",
    mb: "MB",
    custom: "Custom",
    noAudio: "Mute audio (more bitrate for video)",
    saveNext: "Save next to source file",
    stripMeta: "Strip metadata (GPS, device, tags)",
    hwAccel: "Hardware acceleration",
    exact2Pass: "Exact (2-pass)",
    fast1Pass: "Fast (1-pass)",
    plan: "Encoding plan:",
    lowBitrate:
      "Low bitrate: image may look soft. Try a shorter trim or higher MB limit.",
    btnCompress: (mb: number) => `Compress to ${mb} MB`,
    btnCopy: "Trim instantly",
    btnNote: (mb: number) => `Create circle (${mb} MB)`,
    btnGif: "Create GIF",
    btnCleanMeta: "Strip metadata",
    passOf: (p: number) => `Pass ${p} of 2`,
    processing: "Processing...",
    cancel: "Cancel",
    doneSize: "Done! Final size:",
    openFolder: "Show in folder",
    dialogVideo: "Video",
    recBtn: "Record Screen",
    recFullScreen: "Full Screen",
    recRegion: "Region",
    recNoAudio: "No audio",
    recStart: "Start Recording",
    recStop: "Stop",
    recActive: "Recording",
    recOpening: "Opening recording...",
    recClearRegion: "Clear region",
    recRefreshMic: "Refresh microphones",
    recMonitor: "Display",
  },
} as const;

const PRESETS = [10, 25, 50];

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

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem("klipz_lang");
    return saved === "en" ? "en" : "ru";
  });
  const t = I18N[lang];

  const [mode, setMode] = useState<Mode>("compress");
  const [video, setVideo] = useState<VideoMetadata | null>(null);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(0);
  const [startInput, setStartInput] = useState("00:00.0");
  const [endInput, setEndInput] = useState("00:00.0");
  const [targetSizeMb, setTargetSizeMb] = useState<number>(25);
  const [customSize, setCustomSize] = useState<string>("25");
  const [isCustom, setIsCustom] = useState(false);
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
  const [error, setError] = useState<string | null>(null);
  const [playerError, setPlayerError] = useState(false);
  const [previewFramePath, setPreviewFramePath] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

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

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const recRegionRef = useRef<CaptureRegion | null>(null);
  recRegionRef.current = recRegion;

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
    setPlayerError(false);
    setPreviewFramePath(null);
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

  const handleClearVideo = () => {
    setVideo(null);
    setResult(null);
    setError(null);
    setPlayerError(false);
    setPreviewFramePath(null);
    setProgress(null);
  };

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

    invoke<HwEncoderInfo | null>("detect_hw_encoder")
      .then((info) => {
        if (info) setHwInfo(info);
      })
      .catch(() => {});

    void refreshAudioDevices();

    invoke<MonitorInfo[]>("list_monitors")
      .then((list) => {
        setMonitors(list);
        const primary = list.find((m) => m.is_primary) ?? list[0];
        if (primary) setSelectedMonitorIdx(primary.index);
      })
      .catch(() => {});

    listen<CaptureRegion>("region-selected", (event) => {
      setRecRegion(event.payload);
      setShowRecorder(true);
      void invoke("preview_region_border", { region: event.payload }).catch(() => {});
    }).then((fn) => {
      unlistenRegion = fn;
    });

    listen("region-cancelled", () => {
      if (recRegionRef.current) {
        void invoke("preview_region_border", { region: recRegionRef.current }).catch(() => {});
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

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over") {
          setIsDragging(true);
        } else if (event.payload.type === "drop") {
          setIsDragging(false);
          const first = event.payload.paths?.[0];
          if (first) {
            void loadVideoFile(first);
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

  const handleSelectFile = async () => {
    const selected = await open({
      multiple: false,
      filters: [
        {
          name: t.dialogVideo,
          extensions: ["mp4", "mov", "mkv", "avi", "webm", "m4v"],
        },
      ],
    });
    if (typeof selected === "string") {
      await loadVideoFile(selected);
    }
  };

  const trimDuration = Math.max(0.5, endTime - startTime);

  const estimate = useMemo(() => {
    if (!video || mode === "copy" || mode === "gif" || mode === "clean_meta")
      return null;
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
    hwInfo && useHwAccel && (mode === "note" || (mode === "compress" && !twoPass))
      ? hwInfo.encoder
      : null;

  const handleStartCompression = async () => {
    if (!video) return;
    setError(null);
    setResult(null);

    let outputPath: string | null = null;
    if (saveNextToSource) {
      outputPath = await invoke<string>("resolve_output_next_to_source", {
        inputPath: video.path,
        targetSizeMb,
        mode,
      });
    } else {
      const baseName = video.filename.replace(/\.[^.]+$/, "");
      const origExt =
        video.filename.split(".").pop()?.toLowerCase() || "mp4";
      const ext =
        mode === "gif" ? "gif" : mode === "clean_meta" ? origExt : "mp4";
      const suffix =
        mode === "copy"
          ? "trim"
          : mode === "note"
            ? "circle"
            : mode === "gif"
              ? "clip"
              : mode === "clean_meta"
                ? "clean"
                : `${targetSizeMb}MB`;
      outputPath = await save({
        defaultPath: `${baseName}_klipz_${suffix}.${ext}`,
        filters: [
          {
            name: ext.toUpperCase(),
            extensions: [ext],
          },
        ],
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
      : mode === "note"
        ? t.btnNote(targetSizeMb)
        : mode === "gif"
          ? t.btnGif
          : mode === "clean_meta"
            ? t.btnCleanMeta
            : t.btnCompress(targetSizeMb);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Header */}
      <header className="border-b border-zinc-800/80 px-6 py-3.5 flex items-center justify-between bg-zinc-950/80 backdrop-blur">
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

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowRecorder((v) => !v)}
            disabled={compressing}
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

          {video && (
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
                  className="bg-transparent text-zinc-200 focus:outline-none max-w-[180px] text-xs cursor-pointer"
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
            </div>

            <div className="flex items-center gap-2">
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

        {!video ? (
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
                <div className="grid grid-cols-5 gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800">
                  {(
                    [
                      { id: "compress", label: t.modeCompress, icon: Sparkles },
                      { id: "copy", label: t.modeCopy, icon: Scissors },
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

                {/* Mode hint for copy/gif/note */}
                {mode === "copy" && (
                  <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
                    {t.copyHint}
                  </p>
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
                  <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
                    {t.cleanMetaHint}
                  </p>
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

                {/* Options */}
                <div className="flex flex-col gap-2.5 pt-2 border-t border-zinc-800/80">
                  {mode !== "gif" && mode !== "clean_meta" && (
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
                    (mode === "note" || (mode === "compress" && !twoPass)) && (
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
                  <button
                    onClick={() => revealItemInDir(result.output_path)}
                    className="w-full py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-medium text-emerald-200 flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {t.openFolder}
                  </button>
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
    </div>
  );
}
