import { useEffect, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

interface Point {
  x: number;
  y: number;
}

export default function RegionSelector() {
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);

  useEffect(() => {
    document.body.style.background = "transparent";
    document.documentElement.style.background = "transparent";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void getCurrentWindow().close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const rect =
    start && current
      ? {
          x: Math.min(start.x, current.x),
          y: Math.min(start.y, current.y),
          width: Math.abs(current.x - start.x),
          height: Math.abs(current.y - start.y),
        }
      : null;

  const handleMouseUp = async () => {
    if (!rect || rect.width < 20 || rect.height < 20) {
      setStart(null);
      setCurrent(null);
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    await emit("region-selected", {
      x: Math.round(rect.x * dpr),
      y: Math.round(rect.y * dpr),
      width: Math.round(rect.width * dpr),
      height: Math.round(rect.height * dpr),
    });
    await getCurrentWindow().close();
  };

  return (
    <div
      className="fixed inset-0 bg-black/45 select-none cursor-crosshair overflow-hidden"
      onMouseDown={(e) => {
        if (e.button === 2) {
          void getCurrentWindow().close();
          return;
        }
        setStart({ x: e.clientX, y: e.clientY });
        setCurrent({ x: e.clientX, y: e.clientY });
      }}
      onMouseMove={(e) => {
        if (start) {
          setCurrent({ x: e.clientX, y: e.clientY });
        }
      }}
      onMouseUp={() => void handleMouseUp()}
      onContextMenu={(e) => {
        e.preventDefault();
        void getCurrentWindow().close();
      }}
    >
      <div className="fixed top-5 left-1/2 -translate-x-1/2 bg-zinc-950/90 border border-emerald-500/50 text-zinc-100 text-xs px-4 py-2 rounded-full shadow-xl pointer-events-none">
        Выделите область мышью · Esc или ПКМ для отмены
      </div>

      {rect && (
        <div
          className="fixed border-2 border-emerald-400 bg-emerald-400/10 pointer-events-none"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
        >
          <span className="absolute -top-7 left-0 bg-emerald-500 text-zinc-950 font-mono font-semibold text-[11px] px-2 py-0.5 rounded shadow">
            {Math.round(rect.width)} × {Math.round(rect.height)}
          </span>
        </div>
      )}
    </div>
  );
}
