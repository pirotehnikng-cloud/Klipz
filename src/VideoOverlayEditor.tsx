import { useEffect, useRef, useState } from "react";

export interface NormRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Props {
  srcWidth: number;
  srcHeight: number;
  cropRect: NormRect | null;
  blurRect: NormRect | null;
  activeTool: "crop" | "blur" | null;
  onChangeCrop: (r: NormRect | null) => void;
  onChangeBlur: (r: NormRect | null) => void;
}

type DragState =
  | { target: "crop" | "blur"; kind: "move"; startX: number; startY: number; orig: NormRect }
  | { target: "crop" | "blur"; kind: "resize"; handle: string; startX: number; startY: number; orig: NormRect }
  | null;

const HANDLES = [
  { id: "nw", cls: "-top-1.5 -left-1.5 cursor-nwse-resize" },
  { id: "ne", cls: "-top-1.5 -right-1.5 cursor-nesw-resize" },
  { id: "se", cls: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
  { id: "sw", cls: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
];

export default function VideoOverlayEditor({
  srcWidth,
  srcHeight,
  cropRect,
  blurRect,
  activeTool,
  onChangeCrop,
  onChangeBlur,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ left: 0, top: 0, width: 1, height: 1 });
  const dragRef = useRef<DragState>(null);

  useEffect(() => {
    const updateBox = () => {
      const el = containerRef.current;
      if (!el) return;
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      if (cw <= 0 || ch <= 0 || srcWidth <= 0 || srcHeight <= 0) return;

      const vidRatio = srcWidth / srcHeight;
      const boxRatio = cw / ch;
      if (vidRatio > boxRatio) {
        const w = cw;
        const h = cw / vidRatio;
        setBox({ left: 0, top: (ch - h) / 2, width: w, height: h });
      } else {
        const h = ch;
        const w = ch * vidRatio;
        setBox({ left: (cw - w) / 2, top: 0, width: w, height: h });
      }
    };

    updateBox();
    const ro = new ResizeObserver(updateBox);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [srcWidth, srcHeight]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / Math.max(1, box.width);
      const dy = (e.clientY - d.startY) / Math.max(1, box.height);
      const setter = d.target === "crop" ? onChangeCrop : onChangeBlur;

      if (d.kind === "move") {
        const nx = Math.max(0, Math.min(1 - d.orig.w, d.orig.x + dx));
        const ny = Math.max(0, Math.min(1 - d.orig.h, d.orig.y + dy));
        setter({ ...d.orig, x: nx, y: ny });
      } else {
        let { x, y, w, h } = d.orig;
        const min = 0.06;
        if (d.handle.includes("e")) w = Math.max(min, Math.min(1 - x, d.orig.w + dx));
        if (d.handle.includes("s")) h = Math.max(min, Math.min(1 - y, d.orig.h + dy));
        if (d.handle.includes("w")) {
          const nw = Math.max(min, Math.min(d.orig.x + d.orig.w, d.orig.w - dx));
          x = d.orig.x + (d.orig.w - nw);
          w = nw;
        }
        if (d.handle.includes("n")) {
          const nh = Math.max(min, Math.min(d.orig.y + d.orig.h, d.orig.h - dy));
          y = d.orig.y + (d.orig.h - nh);
          h = nh;
        }
        setter({ x, y, w, h });
      }
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [box.width, box.height, onChangeCrop, onChangeBlur]);

  if (!cropRect && !blurRect) return null;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 pointer-events-none z-20"
    >
      <div
        className="absolute"
        style={{
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
        }}
      >
        {cropRect && (
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              dragRef.current = {
                target: "crop",
                kind: "move",
                startX: e.clientX,
                startY: e.clientY,
                orig: { ...cropRect },
              };
            }}
            className={`absolute border-2 border-emerald-400 pointer-events-auto cursor-move ${
              activeTool === "crop" ? "z-30" : "z-20 opacity-85"
            }`}
            style={{
              left: `${cropRect.x * 100}%`,
              top: `${cropRect.y * 100}%`,
              width: `${cropRect.w * 100}%`,
              height: `${cropRect.h * 100}%`,
              boxShadow: "0 0 0 9999px rgba(0,0,0,0.45)",
            }}
          >
            <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-emerald-500 text-zinc-950 font-mono text-[10px] font-semibold pointer-events-none">
              CROP {Math.round(cropRect.w * srcWidth)}×{Math.round(cropRect.h * srcHeight)}
            </span>
            {HANDLES.map((h) => (
              <div
                key={h.id}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  dragRef.current = {
                    target: "crop",
                    kind: "resize",
                    handle: h.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    orig: { ...cropRect },
                  };
                }}
                className={`absolute w-3 h-3 bg-emerald-400 border border-zinc-950 rounded-xs ${h.cls}`}
              />
            ))}
          </div>
        )}

        {blurRect && (
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              dragRef.current = {
                target: "blur",
                kind: "move",
                startX: e.clientX,
                startY: e.clientY,
                orig: { ...blurRect },
              };
            }}
            className={`absolute border-2 border-amber-400 backdrop-blur-md bg-amber-400/15 pointer-events-auto cursor-move ${
              activeTool === "blur" ? "z-30" : "z-20"
            }`}
            style={{
              left: `${blurRect.x * 100}%`,
              top: `${blurRect.y * 100}%`,
              width: `${blurRect.w * 100}%`,
              height: `${blurRect.h * 100}%`,
            }}
          >
            <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-amber-400 text-zinc-950 font-mono text-[10px] font-semibold pointer-events-none">
              BLUR
            </span>
            {HANDLES.map((h) => (
              <div
                key={h.id}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  dragRef.current = {
                    target: "blur",
                    kind: "resize",
                    handle: h.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    orig: { ...blurRect },
                  };
                }}
                className={`absolute w-3 h-3 bg-amber-400 border border-zinc-950 rounded-xs ${h.cls}`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
