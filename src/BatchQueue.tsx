import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Film,
  FolderOpen,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";

export interface BatchVideoItem {
  path: string;
  filename: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  size_bytes: number;
  status: "pending" | "running" | "done" | "error";
  outputPath?: string;
  finalBytes?: number;
  error?: string;
}

interface CompressResult {
  output_path: string;
  final_size_bytes: number;
}

interface Props {
  lang: "ru" | "en";
  items: BatchVideoItem[];
  onAddFiles: (paths: string[]) => void;
  onRemoveItem: (path: string) => void;
  onMoveItem: (index: number, delta: -1 | 1) => void;
  onClearAll: () => void;
  onUpdateItem: (path: string, patch: Partial<BatchVideoItem>) => void;
}

const TARGET_FORMATS = ["mp4", "mkv", "avi", "mov", "webm", "mp3", "m4a"] as const;

export default function BatchQueue({
  lang,
  items,
  onAddFiles,
  onRemoveItem,
  onMoveItem,
  onClearAll,
  onUpdateItem,
}: Props) {
  const [batchMode, setBatchMode] = useState<
    "compress" | "convert" | "clean_meta" | "merge"
  >("compress");
  const [targetSizeMb, setTargetSizeMb] = useState(25);
  const [targetFormat, setTargetFormat] =
    useState<(typeof TARGET_FORMATS)[number]>("mp4");
  const [stripMeta, setStripMeta] = useState(true);
  const [running, setRunning] = useState(false);
  const [mergedResult, setMergedResult] = useState<CompressResult | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [copiedMerge, setCopiedMerge] = useState(false);

  const t =
    lang === "ru"
      ? {
          dropTitle: "Перетащите несколько видео или нажмите для выбора",
          dropSub: "Пакетное сжатие, конвертация, очистка метаданных или склейка",
          add: "Добавить",
          clear: "Очистить",
          modeCompress: "Сжать",
          modeConvert: "Формат",
          modeClean: "Мета",
          modeMerge: "Склеить",
          mergeHint: "Соединяет все клипы по порядку в один MP4 (стрелками меняйте порядок).",
          mergeNeed2: "Добавьте минимум 2 видео для склейки.",
          targetSize: "Лимит на файл",
          format: "Формат",
          stripMeta: "Удалять метаданные",
          start: (n: number) => `Обработать все (${n})`,
          startMerge: (n: number) => `Склеить ${n} клипов`,
          running: "Обработка...",
          openFolder: "В папку",
          copy: "Копировать",
          copied: "Скопировано",
        }
      : {
          dropTitle: "Drop multiple videos or click to browse",
          dropSub: "Batch compress, convert format, strip metadata, or merge clips",
          add: "Add",
          clear: "Clear",
          modeCompress: "Compress",
          modeConvert: "Format",
          modeClean: "Meta",
          modeMerge: "Merge",
          mergeHint: "Joins all clips in order into a single MP4 (use arrows to reorder).",
          mergeNeed2: "Add at least 2 videos to merge.",
          targetSize: "Target size per file",
          format: "Format",
          stripMeta: "Strip metadata",
          start: (n: number) => `Process all (${n})`,
          startMerge: (n: number) => `Merge ${n} clips`,
          running: "Processing...",
          openFolder: "Folder",
          copy: "Copy",
          copied: "Copied",
        };

  const handleBrowse = async () => {
    const selected = await open({
      multiple: true,
      filters: [
        {
          name: "Videos",
          extensions: ["mp4", "mov", "mkv", "avi", "webm", "m4v"],
        },
      ],
    });
    if (Array.isArray(selected) && selected.length > 0) {
      onAddFiles(selected);
    } else if (typeof selected === "string") {
      onAddFiles([selected]);
    }
  };

  const handleRunQueue = async () => {
    if (items.length === 0) return;
    setMergedResult(null);
    setMergeError(null);

    if (batchMode === "merge") {
      if (items.length < 2) {
        setMergeError(t.mergeNeed2);
        return;
      }
      setRunning(true);
      try {
        const outPath = await invoke<string>("resolve_output_next_to_source", {
          inputPath: items[0].path,
          targetSizeMb,
          mode: "merge",
          targetFormat: null,
        });
        const res = await invoke<CompressResult>("merge_videos", {
          paths: items.map((i) => i.path),
          outputPath: outPath,
          stripMetadata: stripMeta,
        });
        setMergedResult(res);
      } catch (err) {
        setMergeError(String(err));
      } finally {
        setRunning(false);
      }
      return;
    }

    setRunning(true);
    for (const item of items) {
      onUpdateItem(item.path, { status: "running", error: undefined });
      try {
        const outPath = await invoke<string>("resolve_output_next_to_source", {
          inputPath: item.path,
          targetSizeMb,
          mode: batchMode,
          targetFormat: batchMode === "convert" ? targetFormat : null,
        });
        const res = await invoke<CompressResult>("compress_video", {
          options: {
            input_path: item.path,
            output_path: outPath,
            start_time: 0,
            end_time: item.duration,
            target_size_mb: targetSizeMb,
            mute: false,
            two_pass: false,
            has_audio: item.has_audio,
            src_width: item.width,
            src_height: item.height,
            src_fps: item.fps,
            mode: batchMode,
            hw_encoder: null,
            strip_metadata: batchMode === "clean_meta" ? true : stripMeta,
            rotate: 0,
            speed: 1.0,
            target_format: batchMode === "convert" ? targetFormat : null,
            crop_rect: null,
            blur_rect: null,
          },
        });
        onUpdateItem(item.path, {
          status: "done",
          outputPath: res.output_path,
          finalBytes: res.final_size_bytes,
        });
      } catch (err) {
        onUpdateItem(item.path, {
          status: "error",
          error: String(err),
        });
      }
    }
    setRunning(false);
  };

  if (items.length === 0) {
    return (
      <div
        onClick={() => void handleBrowse()}
        className="flex-1 min-h-[380px] rounded-2xl border-2 border-dashed border-zinc-800 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900/70 transition flex flex-col items-center justify-center gap-4 cursor-pointer p-8"
      >
        <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-emerald-400">
          <Upload className="w-7 h-7" />
        </div>
        <div className="text-center">
          <p className="text-base font-medium text-zinc-200">{t.dropTitle}</p>
          <p className="text-xs text-zinc-500 mt-1.5">{t.dropSub}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-7 rounded-xl bg-zinc-900/70 border border-zinc-800 p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-300 font-medium flex items-center gap-1.5">
            <Film className="w-4 h-4 text-emerald-400" />
            {items.length}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={() => void handleBrowse()}
              className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> {t.add}
            </button>
            <button
              type="button"
              disabled={running}
              onClick={onClearAll}
              className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" /> {t.clear}
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 max-h-[380px] overflow-y-auto">
          {items.map((item, idx) => (
            <div
              key={item.path}
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs"
            >
              <div className="min-w-0 flex items-center gap-2">
                {batchMode === "merge" && !running && (
                  <div className="flex flex-col gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onMoveItem(idx, -1)}
                      className="text-zinc-500 hover:text-zinc-200 disabled:opacity-20 cursor-pointer"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === items.length - 1}
                      onClick={() => onMoveItem(idx, 1)}
                      className="text-zinc-500 hover:text-zinc-200 disabled:opacity-20 cursor-pointer"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-zinc-200">{item.filename}</p>
                  <p className="text-[10px] text-zinc-500">
                    {(item.size_bytes / (1024 * 1024)).toFixed(2)} MB
                    {item.finalBytes != null
                      ? ` → ${(item.finalBytes / (1024 * 1024)).toFixed(2)} MB`
                      : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {item.status === "running" && (
                  <span className="text-emerald-400 font-mono text-[11px]">
                    ...
                  </span>
                )}
                {item.status === "done" && item.outputPath && (
                  <button
                    type="button"
                    onClick={() => void revealItemInDir(item.outputPath!)}
                    className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 flex items-center gap-1 cursor-pointer text-[11px]"
                  >
                    <FolderOpen className="w-3 h-3" /> {t.openFolder}
                  </button>
                )}
                {item.status === "error" && (
                  <span className="text-red-400 text-[11px]" title={item.error}>
                    ERR
                  </span>
                )}
                {!running && (
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.path)}
                    className="text-zinc-500 hover:text-zinc-200 p-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-5 rounded-xl bg-zinc-900/70 border border-zinc-800 p-4 flex flex-col gap-4 h-fit">
        <div className="grid grid-cols-4 gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800">
          {(
            [
              { id: "compress", label: t.modeCompress },
              { id: "convert", label: t.modeConvert },
              { id: "clean_meta", label: t.modeClean },
              { id: "merge", label: t.modeMerge },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={running}
              onClick={() => setBatchMode(m.id)}
              className={`py-2 px-1 rounded-lg text-[11px] font-medium cursor-pointer transition ${
                batchMode === m.id
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {batchMode === "merge" && (
          <p className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
            {t.mergeHint}
          </p>
        )}

        {batchMode === "compress" && (
          <div>
            <label className="text-xs font-medium text-zinc-300 block mb-2">
              {t.targetSize}
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[10, 25, 50].map((mb) => (
                <button
                  key={mb}
                  type="button"
                  disabled={running}
                  onClick={() => setTargetSizeMb(mb)}
                  className={`py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                    targetSizeMb === mb
                      ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400"
                  }`}
                >
                  {mb} MB
                </button>
              ))}
            </div>
          </div>
        )}

        {batchMode === "convert" && (
          <div>
            <label className="text-xs font-medium text-zinc-300 block mb-2">
              {t.format}
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {TARGET_FORMATS.map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={running}
                  onClick={() => setTargetFormat(fmt)}
                  className={`py-1.5 rounded-lg text-xs font-semibold uppercase border cursor-pointer ${
                    targetFormat === fmt
                      ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400"
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>
        )}

        {batchMode !== "clean_meta" && (
          <button
            type="button"
            disabled={running}
            onClick={() => setStripMeta((v) => !v)}
            className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer disabled:opacity-50"
          >
            <span className="flex items-center gap-2 text-zinc-300">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              {t.stripMeta}
            </span>
            <span
              className={`w-8 h-4 rounded-full transition relative shrink-0 ${
                stripMeta ? "bg-emerald-500" : "bg-zinc-700"
              }`}
            >
              <span
                className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
                  stripMeta ? "left-4.5" : "left-0.5"
                }`}
              />
            </span>
          </button>
        )}

        <button
          type="button"
          disabled={running}
          onClick={() => void handleRunQueue()}
          className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-emerald-500/20 disabled:opacity-60"
        >
          <Sparkles className="w-4 h-4" />
          {running
            ? t.running
            : batchMode === "merge"
              ? t.startMerge(items.length)
              : t.start(items.length)}
        </button>

        {mergeError && (
          <div className="rounded-lg bg-red-500/10 border border-red-500/40 px-3 py-2 text-xs text-red-300">
            {mergeError}
          </div>
        )}

        {mergedResult && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-3 flex flex-col gap-2">
            <div className="text-xs text-emerald-300 flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {(mergedResult.final_size_bytes / (1024 * 1024)).toFixed(2)} MB
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void revealItemInDir(mergedResult.output_path)}
                className="py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" /> {t.openFolder}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await invoke("copy_file_to_clipboard", {
                    path: mergedResult.output_path,
                  });
                  setCopiedMerge(true);
                  window.setTimeout(() => setCopiedMerge(false), 2000);
                }}
                className="py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                {copiedMerge ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedMerge ? t.copied : t.copy}
              </button>
            </div>
          </div>
        )}

        {batchMode !== "merge" && items.every((i) => i.status === "done") && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 px-3 py-2 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {lang === "ru" ? "Очередь завершена." : "Queue finished."}
          </div>
        )}
      </div>
    </div>
  );
}
