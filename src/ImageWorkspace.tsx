import { useEffect, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Crop,
  Droplet,
  FolderOpen,
  Image as ImageIcon,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";

export interface ImageItem {
  path: string;
  filename: string;
  width: number;
  height: number;
  size_bytes: number;
  codec: string;
  status?: "idle" | "running" | "done" | "error";
  outputPath?: string;
  finalBytes?: number;
  error?: string;
}

interface ImageConvertResult {
  output_path: string;
  final_size_bytes: number;
}

type AnnotTool = "arrow" | "rect" | "blur" | "crop";

interface AnnotShape {
  tool: "arrow" | "rect" | "blur";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
}

interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Props {
  lang: "ru" | "en";
  items: ImageItem[];
  onAddFiles: (paths: string[]) => void;
  onRemoveItem: (path: string) => void;
  onClearAll: () => void;
  onUpdateItem: (path: string, patch: Partial<ImageItem>) => void;
}

const IMAGE_FORMATS = ["jpg", "png", "webp", "avif", "bmp"] as const;
const COLORS = ["#ef4444", "#10b981", "#f59e0b", "#ffffff"] as const;
const MAX_WIDTHS: { labelRu: string; labelEn: string; value: number | null }[] = [
  { labelRu: "Оригинал", labelEn: "Original", value: null },
  { labelRu: "1920 px", labelEn: "1920 px", value: 1920 },
  { labelRu: "1280 px", labelEn: "1280 px", value: 1280 },
  { labelRu: "800 px", labelEn: "800 px", value: 800 },
];

export default function ImageWorkspace({
  lang,
  items,
  onAddFiles,
  onRemoveItem,
  onClearAll,
  onUpdateItem,
}: Props) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [format, setFormat] = useState<(typeof IMAGE_FORMATS)[number]>("jpg");
  const [quality, setQuality] = useState(85);
  const [maxWidth, setMaxWidth] = useState<number | null>(null);
  const [stripMeta, setStripMeta] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  // Annotation state for active image
  const [editMode, setEditMode] = useState(false);
  const [tool, setTool] = useState<AnnotTool>("arrow");
  const [color, setColor] = useState<string>("#ef4444");
  const [shapes, setShapes] = useState<AnnotShape[]>([]);
  const [draftShape, setDraftShape] = useState<AnnotShape | null>(null);
  const [cropBox, setCropBox] = useState<CropBox | null>(null);
  const [draftCrop, setDraftCrop] = useState<CropBox | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);

  const activeItem =
    items.find((i) => i.path === selectedPath) ?? items[0] ?? null;

  const t =
    lang === "ru"
      ? {
          dropTitle: "Перетащите картинки сюда или нажмите для выбора",
          dropSub: "PNG, JPG, WebP, BMP, AVIF, GIF, TIFF — просмотр, аннотации и конвертация",
          addMore: "Добавить",
          clear: "Очистить",
          annotate: "Редактор",
          toolArrow: "Стрелка",
          toolRect: "Рамка",
          toolBlur: "Блюр",
          toolCrop: "Кроп",
          undo: "Отменить",
          reset: "Сброс",
          targetFormat: "Целевой формат",
          quality: "Качество",
          resize: "Размер (макс. ширина)",
          stripMeta: "Удалять EXIF / GPS метаданные",
          convertBtn: (n: number) =>
            n > 1 ? `Конвертировать (${n} шт.)` : "Сохранить / Конвертировать",
          converting: "Обработка...",
          openFolder: "В папку",
          copy: "Копировать",
          copied: "Скопировано",
        }
      : {
          dropTitle: "Drop images here or click to browse",
          dropSub: "PNG, JPG, WebP, BMP, AVIF, GIF, TIFF — view, annotate & convert",
          addMore: "Add",
          clear: "Clear",
          annotate: "Annotate",
          toolArrow: "Arrow",
          toolRect: "Box",
          toolBlur: "Blur",
          toolCrop: "Crop",
          undo: "Undo",
          reset: "Reset",
          targetFormat: "Target format",
          quality: "Quality",
          resize: "Resize (max width)",
          stripMeta: "Strip EXIF / GPS metadata",
          convertBtn: (n: number) =>
            n > 1 ? `Convert (${n} files)` : "Save / Convert",
          converting: "Converting...",
          openFolder: "Folder",
          copy: "Copy",
          copied: "Copied",
        };

  useEffect(() => {
    setShapes([]);
    setDraftShape(null);
    setCropBox(null);
    setDraftCrop(null);
    loadedImgRef.current = null;
  }, [activeItem?.path]);

  const redrawCanvas = (
    img: HTMLImageElement,
    allShapes: AnnotShape[],
    activeCrop: CropBox | null
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = img.naturalWidth || 800;
    canvas.height = img.naturalHeight || 600;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);

    const strokeScale = Math.max(3, Math.round(canvas.width / 260));

    for (const s of allShapes) {
      if (s.tool === "blur") {
        const rx = Math.min(s.x1, s.x2);
        const ry = Math.min(s.y1, s.y2);
        const rw = Math.abs(s.x2 - s.x1);
        const rh = Math.abs(s.y2 - s.y1);
        if (rw > 4 && rh > 4) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(rx, ry, rw, rh);
          ctx.clip();
          ctx.filter = `blur(${Math.max(10, strokeScale * 3)}px)`;
          ctx.drawImage(img, 0, 0);
          ctx.restore();
        }
      } else if (s.tool === "rect") {
        ctx.save();
        ctx.strokeStyle = s.color;
        ctx.lineWidth = strokeScale;
        ctx.strokeRect(
          Math.min(s.x1, s.x2),
          Math.min(s.y1, s.y2),
          Math.abs(s.x2 - s.x1),
          Math.abs(s.y2 - s.y1)
        );
        ctx.restore();
      } else if (s.tool === "arrow") {
        const headlen = strokeScale * 4.5;
        const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        ctx.save();
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = strokeScale;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(s.x2, s.y2);
        ctx.lineTo(
          s.x2 - headlen * Math.cos(angle - Math.PI / 6),
          s.y2 - headlen * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          s.x2 - headlen * Math.cos(angle + Math.PI / 6),
          s.y2 - headlen * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    if (activeCrop && activeCrop.w > 10 && activeCrop.h > 10) {
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(0, 0, canvas.width, activeCrop.y);
      ctx.fillRect(
        0,
        activeCrop.y + activeCrop.h,
        canvas.width,
        canvas.height - (activeCrop.y + activeCrop.h)
      );
      ctx.fillRect(0, activeCrop.y, activeCrop.x, activeCrop.h);
      ctx.fillRect(
        activeCrop.x + activeCrop.w,
        activeCrop.y,
        canvas.width - (activeCrop.x + activeCrop.w),
        activeCrop.h
      );
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = Math.max(2, strokeScale * 0.7);
      ctx.strokeRect(activeCrop.x, activeCrop.y, activeCrop.w, activeCrop.h);
      ctx.restore();
    }
  };

  useEffect(() => {
    if (!editMode || !activeItem) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      loadedImgRef.current = img;
      redrawCanvas(
        img,
        draftShape ? [...shapes, draftShape] : shapes,
        draftCrop ?? cropBox
      );
    };
    img.src = convertFileSrc(activeItem.path);
  }, [editMode, activeItem?.path]);

  useEffect(() => {
    if (!editMode || !loadedImgRef.current) return;
    redrawCanvas(
      loadedImgRef.current,
      draftShape ? [...shapes, draftShape] : shapes,
      draftCrop ?? cropBox
    );
  }, [editMode, shapes, draftShape, cropBox, draftCrop]);

  const toCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const exportAnnotatedPng = async (): Promise<string | null> => {
    const img = loadedImgRef.current;
    if (!img) return null;
    const outCanvas = document.createElement("canvas");
    const tmpCanvas = document.createElement("canvas");
    tmpCanvas.width = img.naturalWidth;
    tmpCanvas.height = img.naturalHeight;
    const tCtx = tmpCanvas.getContext("2d");
    if (!tCtx) return null;

    tCtx.drawImage(img, 0, 0);
    const strokeScale = Math.max(3, Math.round(tmpCanvas.width / 260));
    for (const s of shapes) {
      if (s.tool === "blur") {
        const rx = Math.min(s.x1, s.x2);
        const ry = Math.min(s.y1, s.y2);
        const rw = Math.abs(s.x2 - s.x1);
        const rh = Math.abs(s.y2 - s.y1);
        if (rw > 4 && rh > 4) {
          tCtx.save();
          tCtx.beginPath();
          tCtx.rect(rx, ry, rw, rh);
          tCtx.clip();
          tCtx.filter = `blur(${Math.max(10, strokeScale * 3)}px)`;
          tCtx.drawImage(img, 0, 0);
          tCtx.restore();
        }
      } else if (s.tool === "rect") {
        tCtx.save();
        tCtx.strokeStyle = s.color;
        tCtx.lineWidth = strokeScale;
        tCtx.strokeRect(
          Math.min(s.x1, s.x2),
          Math.min(s.y1, s.y2),
          Math.abs(s.x2 - s.x1),
          Math.abs(s.y2 - s.y1)
        );
        tCtx.restore();
      } else if (s.tool === "arrow") {
        const headlen = strokeScale * 4.5;
        const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        tCtx.save();
        tCtx.strokeStyle = s.color;
        tCtx.fillStyle = s.color;
        tCtx.lineWidth = strokeScale;
        tCtx.lineCap = "round";
        tCtx.beginPath();
        tCtx.moveTo(s.x1, s.y1);
        tCtx.lineTo(s.x2, s.y2);
        tCtx.stroke();
        tCtx.beginPath();
        tCtx.moveTo(s.x2, s.y2);
        tCtx.lineTo(
          s.x2 - headlen * Math.cos(angle - Math.PI / 6),
          s.y2 - headlen * Math.sin(angle - Math.PI / 6)
        );
        tCtx.lineTo(
          s.x2 - headlen * Math.cos(angle + Math.PI / 6),
          s.y2 - headlen * Math.sin(angle + Math.PI / 6)
        );
        tCtx.closePath();
        tCtx.fill();
        tCtx.restore();
      }
    }

    if (cropBox && cropBox.w > 10 && cropBox.h > 10) {
      outCanvas.width = Math.round(cropBox.w);
      outCanvas.height = Math.round(cropBox.h);
      const oCtx = outCanvas.getContext("2d");
      if (!oCtx) return null;
      oCtx.drawImage(
        tmpCanvas,
        cropBox.x,
        cropBox.y,
        cropBox.w,
        cropBox.h,
        0,
        0,
        outCanvas.width,
        outCanvas.height
      );
    } else {
      outCanvas.width = tmpCanvas.width;
      outCanvas.height = tmpCanvas.height;
      const oCtx = outCanvas.getContext("2d");
      if (!oCtx) return null;
      oCtx.drawImage(tmpCanvas, 0, 0);
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      outCanvas.toBlob(resolve, "image/png")
    );
    if (!blob) return null;
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
    return invoke<string>("save_temp_png", { bytes });
  };

  const handleBrowse = async () => {
    const selected = await open({
      multiple: true,
      filters: [
        {
          name: "Images",
          extensions: ["png", "jpg", "jpeg", "webp", "bmp", "avif", "gif", "tiff"],
        },
      ],
    });
    if (Array.isArray(selected) && selected.length > 0) {
      onAddFiles(selected);
    } else if (typeof selected === "string") {
      onAddFiles([selected]);
    }
  };

  const handleConvertAll = async () => {
    if (items.length === 0) return;
    setProcessing(true);

    let annotatedTempPath: string | null = null;
    if (editMode && activeItem && (shapes.length > 0 || cropBox !== null)) {
      try {
        annotatedTempPath = await exportAnnotatedPng();
      } catch {
        annotatedTempPath = null;
      }
    }

    for (const item of items) {
      onUpdateItem(item.path, { status: "running", error: undefined });
      try {
        const srcPath =
          annotatedTempPath && activeItem && item.path === activeItem.path
            ? annotatedTempPath
            : item.path;
        const outPath = await invoke<string>(
          "resolve_image_output_next_to_source",
          {
            inputPath: item.path,
            format,
          }
        );
        const res = await invoke<ImageConvertResult>("convert_image", {
          options: {
            input_path: srcPath,
            output_path: outPath,
            format,
            quality,
            max_width: maxWidth,
            strip_metadata: stripMeta,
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
    setProcessing(false);
  };

  const handleCopy = async (path: string) => {
    try {
      await invoke("copy_file_to_clipboard", { path });
      setCopiedPath(path);
      window.setTimeout(() => setCopiedPath(null), 2000);
    } catch {
      // ignore
    }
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
      {/* Left: Viewer / Annotator + Thumbnails */}
      <div className="lg:col-span-7 flex flex-col gap-3">
        {activeItem && (
          <div className="flex flex-col gap-2">
            {/* Annotation toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl px-3 py-2 text-xs">
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 cursor-pointer transition ${
                  editMode
                    ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                    : "bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
                {t.annotate}
              </button>

              {editMode && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "arrow", label: t.toolArrow, icon: ArrowUpRight },
                      { id: "rect", label: t.toolRect, icon: Square },
                      { id: "blur", label: t.toolBlur, icon: Droplet },
                      { id: "crop", label: t.toolCrop, icon: Crop },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTool(id)}
                      className={`px-2 py-1 rounded text-[11px] border flex items-center gap-1 cursor-pointer ${
                        tool === id
                          ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                          : "bg-zinc-950 border-zinc-800 text-zinc-400"
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {label}
                    </button>
                  ))}

                  <div className="flex items-center gap-1 px-1.5">
                    {COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        style={{ backgroundColor: c }}
                        className={`w-4 h-4 rounded-full cursor-pointer border ${
                          color === c
                            ? "border-emerald-400 scale-110"
                            : "border-zinc-700"
                        }`}
                      />
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={shapes.length === 0}
                    onClick={() => setShapes((s) => s.slice(0, -1))}
                    title={t.undo}
                    className="p-1 rounded bg-zinc-950 border border-zinc-800 text-zinc-300 disabled:opacity-30 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={shapes.length === 0 && !cropBox}
                    onClick={() => {
                      setShapes([]);
                      setCropBox(null);
                    }}
                    title={t.reset}
                    className="p-1 rounded bg-zinc-950 border border-zinc-800 text-zinc-300 disabled:opacity-30 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800 aspect-video flex items-center justify-center relative">
              {editMode ? (
                <canvas
                  ref={canvasRef}
                  onMouseDown={(e) => {
                    const pt = toCanvasCoords(e);
                    dragStartRef.current = pt;
                    if (tool === "crop") {
                      setDraftCrop({ x: pt.x, y: pt.y, w: 0, h: 0 });
                    } else {
                      setDraftShape({
                        tool,
                        x1: pt.x,
                        y1: pt.y,
                        x2: pt.x,
                        y2: pt.y,
                        color,
                      });
                    }
                  }}
                  onMouseMove={(e) => {
                    if (!dragStartRef.current) return;
                    const pt = toCanvasCoords(e);
                    if (tool === "crop") {
                      setDraftCrop({
                        x: Math.min(dragStartRef.current.x, pt.x),
                        y: Math.min(dragStartRef.current.y, pt.y),
                        w: Math.abs(pt.x - dragStartRef.current.x),
                        h: Math.abs(pt.y - dragStartRef.current.y),
                      });
                    } else {
                      setDraftShape({
                        tool,
                        x1: dragStartRef.current.x,
                        y1: dragStartRef.current.y,
                        x2: pt.x,
                        y2: pt.y,
                        color,
                      });
                    }
                  }}
                  onMouseUp={() => {
                    if (tool === "crop") {
                      if (draftCrop && draftCrop.w > 10 && draftCrop.h > 10) {
                        setCropBox(draftCrop);
                      }
                      setDraftCrop(null);
                    } else if (draftShape) {
                      const dist = Math.hypot(
                        draftShape.x2 - draftShape.x1,
                        draftShape.y2 - draftShape.y1
                      );
                      if (dist > 6) {
                        setShapes((prev) => [...prev, draftShape]);
                      }
                      setDraftShape(null);
                    }
                    dragStartRef.current = null;
                  }}
                  className="max-w-full max-h-full object-contain cursor-crosshair"
                />
              ) : (
                <img
                  src={convertFileSrc(activeItem.outputPath ?? activeItem.path)}
                  alt={activeItem.filename}
                  className="max-w-full max-h-full object-contain"
                />
              )}

              <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 bg-zinc-950/85 backdrop-blur border border-zinc-800 rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-300 pointer-events-none">
                <span className="truncate font-medium">{activeItem.filename}</span>
                <span className="font-mono text-zinc-400 shrink-0">
                  {activeItem.width}×{activeItem.height} ·{" "}
                  {((activeItem.finalBytes ?? activeItem.size_bytes) / 1024).toFixed(0)} KB
                </span>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400 flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
              {items.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={processing}
                onClick={() => void handleBrowse()}
                className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3 h-3" /> {t.addMore}
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={onClearAll}
                className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <Trash2 className="w-3 h-3" /> {t.clear}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto">
            {items.map((item) => (
              <div
                key={item.path}
                onClick={() => setSelectedPath(item.path)}
                className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition ${
                  activeItem?.path === item.path
                    ? "bg-emerald-500/10 border-emerald-500/50"
                    : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={convertFileSrc(item.path)}
                    alt=""
                    className="w-7 h-7 rounded object-cover shrink-0 bg-zinc-900"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-zinc-200">{item.filename}</p>
                    <p className="text-[10px] text-zinc-500">
                      {item.width}×{item.height} · {(item.size_bytes / 1024).toFixed(0)} KB
                      {item.finalBytes != null
                        ? ` → ${(item.finalBytes / 1024).toFixed(0)} KB`
                        : ""}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {item.status === "done" && item.outputPath && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopy(item.outputPath!);
                        }}
                        className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] text-zinc-200 flex items-center gap-1 cursor-pointer"
                      >
                        {copiedPath === item.outputPath ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedPath === item.outputPath ? t.copied : t.copy}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void revealItemInDir(item.outputPath!);
                        }}
                        className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-[10px] text-emerald-300 flex items-center gap-1 cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3" />
                        {t.openFolder}
                      </button>
                    </>
                  )}
                  {item.status === "running" && (
                    <span className="text-[10px] text-emerald-400 font-mono">...</span>
                  )}
                  {item.status === "error" && (
                    <span className="text-[10px] text-red-400" title={item.error}>
                      ERR
                    </span>
                  )}
                  {!processing && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveItem(item.path);
                      }}
                      className="text-zinc-500 hover:text-zinc-200 p-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Converter options */}
      <div className="lg:col-span-5 flex flex-col gap-4">
        <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-4 flex flex-col gap-4">
          <div>
            <label className="text-xs font-medium text-zinc-300 block mb-2">
              {t.targetFormat}
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              {IMAGE_FORMATS.map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={processing}
                  onClick={() => setFormat(fmt)}
                  className={`py-2 rounded-lg text-xs font-semibold uppercase border transition cursor-pointer ${
                    format === fmt
                      ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {(format === "jpg" || format === "webp" || format === "avif") && (
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-zinc-300">{t.quality}</span>
                <span className="font-mono text-emerald-400">{quality}%</span>
              </div>
              <input
                type="range"
                min={20}
                max={100}
                step={5}
                disabled={processing}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>
          )}

          <div>
            <label className="text-xs font-medium text-zinc-300 block mb-2">
              {t.resize}
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {MAX_WIDTHS.map((opt) => (
                <button
                  key={String(opt.value)}
                  type="button"
                  disabled={processing}
                  onClick={() => setMaxWidth(opt.value)}
                  className={`py-1.5 rounded-lg text-[11px] border transition cursor-pointer ${
                    maxWidth === opt.value
                      ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                  }`}
                >
                  {lang === "ru" ? opt.labelRu : opt.labelEn}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={processing}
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

          <button
            type="button"
            disabled={processing}
            onClick={() => void handleConvertAll()}
            className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-emerald-500/20 disabled:opacity-60"
          >
            <Sparkles className="w-4 h-4" />
            {processing ? t.converting : t.convertBtn(items.length)}
          </button>

          {items.every((i) => i.status === "done") && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 px-3 py-2 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {lang === "ru" ? "Все файлы сохранены рядом с исходниками." : "All files saved next to sources."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
