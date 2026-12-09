import { useEffect, useRef, useState } from "react";

/** Wordmark letter-spaces apart while a counter runs 000 → 100. Once per session. */
export function Preloader() {
  const [done, setDone] = useState(true);
  const [out, setOut] = useState(false);
  const count = useRef<HTMLSpanElement>(null);
  const mark = useRef<HTMLHeadingElement>(null);
  const line = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    // StrictMode double-mounts effects; without this the second pass would see
    // the session flag already set, bail out, and leave the overlay stuck.
    const entered = sessionStorage.getItem("solenne-entered");
    if (entered === "1") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      sessionStorage.setItem("solenne-entered", "1");
      return;
    }
    setDone(false);
    const start = performance.now();
    let raf = 0;
    let timer = 0;
    const finish = () => {
      sessionStorage.setItem("solenne-entered", "1");
      setOut(true);
      timer = window.setTimeout(() => setDone(true), 500);
    };
    const tick = () => {
      const t = Math.min(1, (performance.now() - start) / 1900);
      const e = 1 - Math.pow(1 - t, 3);
      if (count.current) count.current.textContent = String(Math.round(e * 100)).padStart(3, "0");
      if (mark.current) mark.current.style.letterSpacing = `${0.14 + e * 0.36}em`;
      if (line.current) line.current.style.transform = `scaleX(${e})`;
      if (t < 1) raf = requestAnimationFrame(tick);
      else {
        if (line.current) line.current.style.background = "var(--beryl)";
        finish();
      }
    };
    raf = requestAnimationFrame(tick);
    // safety net: never let the veil trap the page
    const bail = window.setTimeout(finish, 4000);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(bail);
      window.clearTimeout(timer);
    };
  }, []);

  if (done) return null;

  return (
    <div
      className="fixed inset-0 z-[80] transition-opacity duration-500"
      style={{
        background: "var(--porcelain)",
        opacity: out ? 0 : 1,
        pointerEvents: out ? "none" : "auto",
      }}
    >

      <div className="flex h-full items-center justify-center">
        <h1 className="display text-[13px] md:text-base" style={{ letterSpacing: "0.14em" }} ref={mark}>
          SOLENNE
        </h1>
      </div>
      <span className="mono absolute bottom-8 left-8" style={{ color: "var(--fog)" }} ref={count}>
        000
      </span>
      <span
        ref={line}
        className="absolute bottom-[calc(2rem+7px)] left-8 right-8 block h-px origin-left"
        style={{ background: "var(--glass)", transform: "scaleX(0)" }}
      />
    </div>
  );
}
