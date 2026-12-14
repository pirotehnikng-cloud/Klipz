import { useEffect, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, X } from "lucide-react";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CaptureRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SelectorInitData {
  bg_path: string | null;
  region: CaptureRegion | null;
  monitor_x: number;
  monitor_y: number;
  monitor_w: number;
  monitor_h: number;
}

type DragMode =
  | { type: "draw"; startX: number; startY: number }
  | { type: "move"; offsetX: number; offsetY: number }
  | { type: "resize"; handle: Handle; orig: Rect; startX: number; startY: number }
  | null;

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const HANDLES: { id: Handle; cursor: string; posClass: string }[] = [
  { id: "nw", cursor: "nwse-resize", posClass: "-top-1.5 -left-1.5" },
  { id: "n", cursor: "ns-resize", posClass: "-top-1.5 left-1/2 -translate-x-1/2" },
  { id: "ne", cursor: "nesw-resize", posClass: "-top-1.5 -right-1.5" },
  { id: "e", cursor: "ew-resize", posClass: "top-1/2 -translate-y-1/2 -right-1.5" },
  { id: "se", cursor: "nwse-resize", posClass: "-bottom-1.5 -right-1.5" },
  { id: "s", cursor: "ns-resize", posClass: "-bottom-1.5 left-1/2 -translate-x-1/2" },
  { id: "sw", cursor: "nesw-resize", posClass: "-bottom-1.5 -left-1.5" },
  { id: "w", cursor: "ew-resize", posClass: "top-1/2 -translate-y-1/2 -left-1.5" },
];

export default function RegionSelector() {
  const [bgSrc, setBgSrc] = useState<string | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [monitorOrigin, setMonitorOrigin] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const dragRef = useRef<DragMode>(null);

  const cancelAndClose = async () => {
    await emit("region-cancelled");
    await getCurrentWindow().close();
  };

  const confirmAndClose = async (targetRect: Rect | null) => {
    if (!targetRect || targetRect.width < 20 || targetRect.height < 20) {
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    await emit("region-selected", {
      x: monitorOrigin.x + Math.round(targetRect.x * dpr),
      y: monitorOrigin.y + Math.round(targetRect.y * dpr),
      width: Math.round(targetRect.width * dpr),
      height: Math.round(targetRect.height * dpr),
    });
    await getCurrentWindow().close();
  };

  useEffect(() => {
    invoke<SelectorInitData>("get_selector_init")
      .then((data) => {
        if (data.bg_path) {
          setBgSrc(convertFileSrc(data.bg_path));
        }
        setMonitorOrigin({ x: data.monitor_x, y: data.monitor_y });
        if (data.region) {
          const dpr = window.devicePixelRatio || 1;
          const localX = (data.region.x - data.monitor_x) / dpr;
          const localY = (data.region.y - data.monitor_y) / dpr;
          if (
            localX >= -20 &&
            localY >= -20 &&
            localX < data.monitor_w / dpr &&
            localY < data.monitor_h / dpr
          ) {
            setRect({
              x: Math.max(0, localX),
              y: Math.max(0, localY),
              width: data.region.width / dpr,
              height: data.region.height / dpr,
            });
          }
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void cancelAndClose();
      } else if (e.key === "Enter" && rect && rect.width >= 20 && rect.height >= 20) {
        void confirmAndClose(rect);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rect]);

  const handleMouseMove = (e: React.MouseEvent) => {
    const drag = dragRef.current;
    if (!drag) return;

    if (drag.type === "draw") {
      const x = Math.min(drag.startX, e.clientX);
      const y = Math.min(drag.startY, e.clientY);
      const width = Math.abs(e.clientX - drag.startX);
      const height = Math.abs(e.clientY - drag.startY);
      setRect({ x, y, width, height });
    } else if (drag.type === "move" && rect) {
      const maxX = window.innerWidth - rect.width;
      const maxY = window.innerHeight - rect.height;
      setRect({
        ...rect,
        x: Math.max(0, Math.min(maxX, e.clientX - drag.offsetX)),
        y: Math.max(0, Math.min(maxY, e.clientY - drag.offsetY)),
      });
    } else if (drag.type === "resize") {
      const { handle, orig, startX, startY } = drag;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      let { x, y, width, height } = orig;
      const minSize = 20;

      if (handle.includes("e")) {
        width = Math.max(minSize, orig.width + dx);
      }
      if (handle.includes("s")) {
        height = Math.max(minSize, orig.height + dy);
      }
      if (handle.includes("w")) {
        const nextW = Math.max(minSize, orig.width - dx);
        x = orig.x + (orig.width - nextW);
        width = nextW;
      }
      if (handle.includes("n")) {
        const nextH = Math.max(minSize, orig.height - dy);
        y = orig.y + (orig.height - nextH);
        height = nextH;
      }
      setRect({ x, y, width, height });
    }
  };

  const handleMouseUp = () => {
    if (dragRef.current?.type === "draw" && rect && (rect.width < 20 || rect.height < 20)) {
      setRect(null);
    }
    dragRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 bg-zinc-950 select-none cursor-crosshair overflow-hidden"
      onMouseDown={(e) => {
        if (e.button === 2) {
          void cancelAndClose();
          return;
        }
        dragRef.current = { type: "draw", startX: e.clientX, startY: e.clientY };
        setRect({ x: e.clientX, y: e.clientY, width: 0, height: 0 });
      }}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onContextMenu={(e) => {
        e.preventDefault();
        void cancelAndClose();
      }}
    >
      {bgSrc && (
        <img
          src={bgSrc}
          alt=""
          draggable={false}
          className="fixed inset-0 w-full h-full object-fill pointer-events-none"
        />
      )}

      {!rect && <div className="fixed inset-0 bg-black/50 pointer-events-none" />}

      {/* Top instruction & action bar */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 bg-zinc-950/90 backdrop-blur border border-zinc-700 text-zinc-100 text-xs px-3.5 py-2 rounded-full shadow-2xl cursor-default"
      >
        <span className="text-zinc-300">
          Выделите область, перетащите или потяните за края
        </span>
        {rect && rect.width >= 20 && rect.height >= 20 && (
          <button
            type="button"
            onClick={() => void confirmAndClose(rect)}
            className="px-2.5 py-1 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            Готово (Enter)
          </button>
        )}
        <button
          type="button"
          onClick={() => void cancelAndClose()}
          className="px-2.5 py-1 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          Esc
        </button>
      </div>

      {/* Selection Box with bright cutout + move + 8 resize handles */}
      {rect && (
        <div
          onMouseDown={(e) => {
            e.stopPropagation();
            if (e.button === 2) {
              void cancelAndClose();
              return;
            }
            dragRef.current = {
              type: "move",
              offsetX: e.clientX - rect.x,
              offsetY: e.clientY - rect.y,
            };
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            void confirmAndClose(rect);
          }}
          className="fixed border-2 border-emerald-400 cursor-move z-30"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.5)",
          }}
        >
          <span className="absolute -top-7 left-0 bg-emerald-500 text-zinc-950 font-mono font-semibold text-[11px] px-2 py-0.5 rounded shadow pointer-events-none whitespace-nowrap">
            {Math.round(rect.width * (window.devicePixelRatio || 1))} ×{" "}
            {Math.round(rect.height * (window.devicePixelRatio || 1))}
          </span>

          {HANDLES.map((h) => (
            <div
              key={h.id}
              onMouseDown={(e) => {
                e.stopPropagation();
                dragRef.current = {
                  type: "resize",
                  handle: h.id,
                  orig: { ...rect },
                  startX: e.clientX,
                  startY: e.clientY,
                };
              }}
              style={{ cursor: h.cursor }}
              className={`absolute w-3 h-3 bg-emerald-400 border border-zinc-950 rounded-xs shadow ${h.posClass}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
