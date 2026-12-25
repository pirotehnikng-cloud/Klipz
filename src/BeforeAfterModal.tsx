import { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { X } from "lucide-react";

interface Props {
  beforePath: string;
  afterPath: string;
  beforeLabel: string;
  afterLabel: string;
  title: string;
  onClose: () => void;
}

export default function BeforeAfterModal({
  beforePath,
  afterPath,
  beforeLabel,
  afterLabel,
  title,
  onClose,
}: Props) {
  const [split, setSplit] = useState(50);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        className="bg-zinc-900 border border-zinc-700 rounded-2xl max-w-4xl w-full p-4 flex flex-col gap-3 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden select-none border border-zinc-800">
          <img
            src={convertFileSrc(afterPath)}
            alt={afterLabel}
            draggable={false}
            className="absolute inset-0 w-full h-full object-contain"
          />

          <div
            className="absolute inset-0 overflow-hidden"
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
          >
            <img
              src={convertFileSrc(beforePath)}
              alt={beforeLabel}
              draggable={false}
              className="w-full h-full object-contain"
            />
          </div>

          <div
            className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.9)] pointer-events-none"
            style={{ left: `${split}%` }}
          />

          <span className="absolute top-3 left-3 px-2 py-0.5 rounded bg-black/70 text-[11px] font-medium text-zinc-200 border border-zinc-700">
            {beforeLabel}
          </span>
          <span className="absolute top-3 right-3 px-2 py-0.5 rounded bg-emerald-500/20 text-[11px] font-medium text-emerald-300 border border-emerald-500/40">
            {afterLabel}
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={100}
          value={split}
          onChange={(e) => setSplit(Number(e.target.value))}
          className="w-full accent-emerald-500 cursor-ew-resize"
        />
      </div>
    </div>
  );
}
