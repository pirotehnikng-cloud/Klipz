import { useEffect } from "react";

export default function RegionBorder() {
  useEffect(() => {
    document.body.style.background = "transparent";
    document.documentElement.style.background = "transparent";
  }, []);

  return (
    <div className="fixed inset-0 pointer-events-none border-2 border-dashed border-red-500/90 box-border" />
  );
}
