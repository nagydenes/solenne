import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { hover } from "./Cursor";
import { COLLECTION_EVENT, stage } from "@/lib/stage";

const NUMERALS = ["—", "I", "II", "III", "IV", "V", "V"];

export function Nav() {
  const [open, setOpen] = useState(false);
  const numeral = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      const i = Math.max(0, Math.min(6, Math.round(stage.path)));
      const n = stage.mode === "room" ? NUMERALS[i] : NUMERALS[i];
      if (numeral.current && numeral.current.textContent !== `${n} / V`) {
        numeral.current.textContent = `${n} / V`;
      }
    }, 180);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
      if (e.key === "Tab" && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>("button, a, [tabindex]");
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    panel.current?.querySelector<HTMLElement>("button")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <header
        className="fixed inset-x-0 top-0 z-50 flex items-start justify-between p-6 md:p-8"
        style={{ mixBlendMode: "difference", color: "#F2F3F0" }}
      >
        <Link
          to="/"
          className="display text-[13px] md:text-sm"
          onPointerEnter={() => hover("OPEN")}
          onPointerLeave={() => hover("")}
          style={{ letterSpacing: "0.34em" }}
        >
          SOLENNE
        </Link>
        <nav className="flex items-center gap-4 md:gap-7">
          <Link
            to="/"
            hash="collection"
            // the panel is fixed: there is nothing to scroll into view, so
            // the home page walks there itself (or starts there, from a room)
            resetScroll={false}
            hashScrollIntoView={false}
            onClick={() => window.dispatchEvent(new Event(COLLECTION_EVENT))}
            className="mono hidden md:inline"
            onPointerEnter={() => hover("OPEN")}
            onPointerLeave={() => hover("")}
          >
            COLLECTION
          </Link>
          <button
            className="mono"
            onClick={() => setOpen(true)}
            onPointerEnter={() => hover("OPEN")}
            onPointerLeave={() => hover("")}
          >
            THE HOUSE
          </button>
          <a
            href="mailto:archive@solenne.maison"
            className="mono hidden md:inline"
            onPointerEnter={() => hover("OPEN")}
            onPointerLeave={() => hover("")}
          >
            CONTACT
          </a>
          <span ref={numeral} className="mono" style={{ opacity: 0.7 }}>
            — / V
          </span>
        </nav>
      </header>

      {open && (
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label="The House"
          className="fixed inset-0 z-[65] flex items-center justify-center px-8"
          style={{ background: "var(--porcelain)" }}
        >
          <div className="max-w-[34rem] soft-in">
            <p className="mono" style={{ color: "var(--fog)" }}>
              THE HOUSE
            </p>
            <p
              className="editorial mt-8 text-[1.5rem] leading-[1.7] md:text-[1.75rem]"
              style={{ color: "var(--ink)" }}
            >
              Solenne keeps five stones. It does not sell them; it introduces them. Founded on the
              belief that a diamond of the first water deserves a first meeting.
            </p>
            <div className="mt-12 h-px w-full" style={{ background: "var(--glass)" }} />
            <button
              className="mono mt-6"
              onClick={() => setOpen(false)}
              onPointerEnter={() => hover("OPEN")}
              onPointerLeave={() => hover("")}
              style={{ color: "var(--beryl)" }}
            >
              CLOSE
            </button>
          </div>
        </div>
      )}
    </>
  );
}
