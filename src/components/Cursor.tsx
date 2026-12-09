import { useEffect, useRef } from "react";

import { stage } from "@/lib/stage";

/** 6px Beryl dot + 28px Ink ring with a 1px chromatic fringe. Desktop only. */
export function Cursor() {
  const dot = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let x = window.innerWidth / 2;
    let y = window.innerHeight / 2;
    let rx = x;
    let ry = y;
    let raf = 0;
    let last = "";

    const onMove = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
    };
    const loop = () => {
      rx += (x - rx) * 0.12;
      ry += (y - ry) * 0.12;
      if (dot.current) dot.current.style.transform = `translate3d(${x - 3}px,${y - 3}px,0)`;
      const size = stage.cursorLabel ? 56 : 28;
      if (ring.current) {
        ring.current.style.transform = `translate3d(${rx - size / 2}px,${ry - size / 2}px,0)`;
        ring.current.style.width = `${size}px`;
        ring.current.style.height = `${size}px`;
      }
      if (label.current && stage.cursorLabel !== last) {
        last = stage.cursorLabel;
        label.current.textContent = stage.cursorLabel;
        label.current.style.opacity = stage.cursorLabel ? "1" : "0";
      }
      raf = requestAnimationFrame(loop);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    raf = requestAnimationFrame(loop);
    document.documentElement.style.cursor = "none";
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
      document.documentElement.style.cursor = "";
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-[70] hidden md:block">
      <div
        ref={dot}
        className="absolute left-0 top-0 h-1.5 w-1.5 rounded-full"
        style={{ background: "var(--beryl)" }}
      />
      <div
        ref={ring}
        className="absolute left-0 top-0 flex items-center justify-center rounded-full transition-[width,height] duration-500"
        style={{
          border: "1px solid var(--ink)",
          boxShadow: "1px 0 0 rgba(255,107,94,.55), -1px 0 0 rgba(108,123,255,.55)",
        }}
      >
        <span
          ref={label}
          className="mono opacity-0 transition-opacity duration-300"
          style={{ color: "var(--ink)", fontSize: 9 }}
        />
      </div>
    </div>
  );
}

export function hover(labelText: "" | "VIEW" | "OPEN" | "DRAG") {
  stage.cursorLabel = labelText;
}
