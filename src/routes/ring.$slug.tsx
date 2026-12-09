import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";


import { hover } from "@/components/Cursor";
import { RarityGauge } from "@/components/MuseumLabel";
import { bySlug, fullSpec, rings, SETTING_LINE } from "@/data/rings";
import { stage } from "@/lib/stage";

export const Route = createFileRoute("/ring/$slug")({
  loader: ({ params }) => {
    const ring = bySlug(params.slug);
    if (!ring) throw notFound();
    return { ring };
  },
  head: ({ loaderData }) => {
    if (!loaderData)
      return { meta: [{ title: "Not found — SOLENNE" }, { name: "robots", content: "noindex" }] };
    const r = loaderData.ring;
    return {
      meta: [
        { title: `${r.name} — SOLENNE` },
        { name: "description", content: `${r.subtitle}. ${fullSpec(r)}.` },
        { property: "og:title", content: `${r.name} — ${r.subtitle}` },
        { property: "og:description", content: r.mythology },
      ],
    };
  },
  component: Room,
});

function Room() {
  const { ring } = Route.useLoaderData();
  const navigate = useNavigate();
  const [examine, setExamine] = useState(false);
  const [view, setView] = useState<"RING" | "DIAMOND" | "BOTH">("BOTH");
  const [light, setLight] = useState(0.72);
  const editorial = useRef<HTMLDivElement>(null);

  useEffect(() => {
    stage.mode = "room";
    stage.slug = ring.slug;
    stage.examine = false;
    stage.view = "BOTH";
    stage.extract = 0;
    stage.halo = 0;
    stage.path = rings.findIndex((r) => r.slug === ring.slug) + 1;
    window.scrollTo(0, 0);

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      stage.extract = 1;
      return () => {
        stage.mode = "home";
        stage.slug = null;
      };
    }

    let cleanup = () => {};
    (async () => {
      const [{ default: Lenis }, gsapMod] = await Promise.all([import("lenis"), import("gsap")]);
      const gsap = gsapMod.gsap ?? gsapMod.default;
      const lenis = new Lenis({ lerp: 0.08 });
      const ticker = (time: number) => lenis.raf(time * 1000);
      gsap.ticker.add(ticker);

      const mobile = window.matchMedia("(max-width: 767px)").matches;
      const D = mobile ? 2.2 / 3.2 : 1;

      // THE EXTRACTION — stillness, then the stone wakes, then it rises
      const tl = gsap.timeline({ delay: 1.1 });
      tl.to(stage, { halo: 1, duration: 0.6 * D, ease: "power1.inOut" }, 0.8 * D)
        .to(stage, { halo: 0, duration: 0.5 * D, ease: "power1.out" }, 1.4 * D)
        .to(stage, { extract: 1, duration: 1.8 * D, ease: "power2.inOut" }, 1.2 * D);

      if (editorial.current) {
        gsap.fromTo(
          editorial.current.querySelectorAll("[data-stagger]"),
          { y: 22, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 1.2,
            stagger: 0.08,
            ease: "power3.out",
            delay: 2.2 * D,
          },
        );
      }

      cleanup = () => {
        tl.kill();
        gsap.ticker.remove(ticker);
        lenis.destroy();
      };
    })();

    return () => {
      cleanup();
      stage.mode = "home";
      stage.slug = null;
      stage.examine = false;
      stage.extract = 0;
      stage.view = "BOTH";
    };
  }, [ring.slug]);

  useEffect(() => {
    stage.examine = examine;
    stage.cursorLabel = examine ? "DRAG" : "";
  }, [examine]);

  useEffect(() => {
    stage.view = view;
  }, [view]);

  useEffect(() => {
    stage.light = light;
  }, [light]);

  const goBack = async () => {
    const gsapMod = await import("gsap");
    const gsap = gsapMod.gsap ?? gsapMod.default;
    // reverse the extraction during the flight home
    gsap.to(stage, { extract: 0, duration: 1.2, ease: "power2.inOut" });
    setTimeout(() => navigate({ to: "/" }), 700);
  };

  return (
    <div className="relative">
      <div
        className="transition-opacity duration-700"
        style={{ opacity: examine ? 0.1 : 1, pointerEvents: examine ? "none" : "auto" }}
      >
        {/* THE LABEL — beside the risen stone */}
        <section
          ref={editorial}
          className="flex min-h-screen items-end px-6 pb-24 md:items-center md:pl-[8vw] md:pb-0"
        >
          <div className="max-w-[30rem]">
            <p data-stagger className="mono" style={{ color: "var(--beryl)" }}>
              THE DIAMOND
            </p>
            <h1
              data-stagger
              className="display mt-4 leading-[0.95]"
              style={{ fontSize: "clamp(2.2rem, 7vw, 6rem)" }}
            >
              {ring.name}
            </h1>
            <p
              data-stagger
              className="editorial mt-3 italic"
              style={{ fontSize: "clamp(1.05rem,1.6vw,1.5rem)" }}
            >
              {ring.subtitle}
            </p>
            <p data-stagger className="mono mt-8 leading-[2]" style={{ color: "var(--fog)" }}>
              {fullSpec(ring)}
            </p>
            <div data-stagger>
              <RarityGauge value={ring.rarity} />
            </div>
          </div>
        </section>

        {/* editorial columns */}
        <section className="px-6 pb-40 md:px-[8vw]">
          <div className="max-w-[34rem]">
            <p className="mono" style={{ color: "var(--fog)" }}>
              THE ORIGIN
            </p>
            <p className="editorial mt-6 text-[1.35rem] leading-[1.75] md:text-[1.6rem]">
              {ring.mythology}
            </p>
          </div>

          <div className="mt-32 max-w-[34rem]">
            <p className="mono" style={{ color: "var(--fog)" }}>
              THE STORY
            </p>
            <p className="editorial mt-6 text-[1.35rem] leading-[1.75] md:text-[1.6rem]">
              {ring.story}
            </p>
          </div>

          <div className="mt-32 max-w-[34rem]">
            <p className="mono" style={{ color: "var(--fog)" }}>
              THE SETTING
            </p>
            <p className="mono-11 mt-6" style={{ color: "var(--ink)" }}>
              {SETTING_LINE}
            </p>
          </div>

          <div className="mt-24 flex max-w-[34rem] flex-col gap-6 border-t pt-8" style={{ borderColor: "var(--glass)" }}>
            <button
              className="mono text-left"
              style={{ color: "var(--beryl)" }}
              onClick={() => setExamine(true)}
              onPointerEnter={() => hover("OPEN")}
              onPointerLeave={() => hover("")}
            >
              EXAMINE →
            </button>
            <button
              className="mono text-left"
              onClick={goBack}
              onPointerEnter={() => hover("OPEN")}
              onPointerLeave={() => hover("")}
            >
              RETURN TO THE COLLECTION →
            </button>
          </div>
        </section>
      </div>

      {/* THE VIEWER — portalled so it sits above the persistent canvas */}
      {examine &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center px-4 pb-8">

          <div
            className="pointer-events-auto flex w-full max-w-[46rem] flex-col items-center gap-5 border-t pt-5 md:flex-row md:justify-between"
            style={{ borderColor: "var(--glass)" }}
          >
            <div className="flex items-center gap-5">
              {(["RING", "DIAMOND", "BOTH"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className="mono min-h-[44px] px-1 transition-colors duration-300"
                  style={{ color: view === v ? "var(--beryl)" : "var(--fog)" }}
                >
                  {v}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-3">
              <span className="mono" style={{ color: "var(--fog)" }}>
                DARK
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={light}
                aria-label="Light"
                onChange={(e) => setLight(Number(e.target.value))}
                className="h-[44px] w-[140px] appearance-none bg-transparent"
                style={{
                  backgroundImage: "linear-gradient(var(--glass), var(--glass))",
                  backgroundSize: "100% 1px",
                  backgroundPosition: "center",
                  backgroundRepeat: "no-repeat",
                }}
              />
              <span className="mono" style={{ color: "var(--fog)" }}>
                SUNLIGHT
              </span>
            </label>

            <button
              className="mono min-h-[44px]"
              onClick={() => setExamine(false)}
              onPointerEnter={() => hover("OPEN")}
              onPointerLeave={() => hover("")}
            >
              CLOSE
            </button>
          </div>
        </div>,
          document.body,
        )}


      {!examine && (
        <Link
          to="/"
          className="mono fixed bottom-8 left-6 z-40 md:left-8"
          style={{ color: "var(--fog)" }}
          onPointerEnter={() => hover("OPEN")}
          onPointerLeave={() => hover("")}
        >
          ← THE COLLECTION
        </Link>
      )}

      <style>{`
        input[type="range"]::-webkit-slider-thumb {
          appearance: none;
          width: 10px;
          height: 10px;
          border-radius: 9999px;
          background: var(--beryl);
        }
        input[type="range"]::-moz-range-thumb {
          width: 10px;
          height: 10px;
          border: 0;
          border-radius: 9999px;
          background: var(--beryl);
        }
      `}</style>
    </div>
  );
}
