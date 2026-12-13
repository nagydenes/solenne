import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { hover } from "@/components/Cursor";
import { MuseumLabel } from "@/components/MuseumLabel";
import { rings } from "@/data/rings";
import { COLLECTION_EVENT, stage } from "@/lib/stage";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SOLENNE — THE FIRST WATER" },
      {
        name: "description",
        content:
          "Five extraordinary diamonds, five rooms, one visit. An immersive exhibition by the haute joaillerie house SOLENNE.",
      },
      { property: "og:title", content: "SOLENNE — THE FIRST WATER" },
      {
        property: "og:description",
        content:
          "Five extraordinary diamonds, five rooms, one visit. An immersive exhibition by the haute joaillerie house SOLENNE.",
      },
    ],
  }),
  component: Home,
});

/**
 * The walk's lengths, in scroll units. A unit is 1vh, but never more than
 * 8.6px: a wheel notch is 100px whatever the monitor, so lengths in plain vh
 * grew with the screen — on a 1440px-tall one a station took ~29 notches, and
 * the first six of them moved nothing at all. Now a station is about one
 * phone screen of swiping, or eight or nine notches of the wheel.
 */
const STATION = 100;
/** at each station the walk stands still this long, so the label can be read */
const HOLD = 25;
const ARRIVAL = 70;
const COLLECTION = 80;
const WALK = ARRIVAL + STATION * 4 + HOLD + COLLECTION;
const UNIT = "min(1vh, 8.6px)";

/**
 * Its own component: as part of Home, the ticking second re-rendered the whole
 * page — five full-screen panels and every ref callback — once a second, mid-scroll.
 */
function Clock() {
  const [clock, setClock] = useState("");

  useEffect(() => {
    const tick = () =>
      setClock(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  return <span>{clock}</span>;
}

function Home() {
  const navigate = useNavigate();
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const arrival = useRef<HTMLDivElement>(null);
  const collection = useRef<HTMLDivElement>(null);
  const hotspot = useRef<HTMLButtonElement>(null);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    stage.mode = "home";
    stage.slug = null;
    stage.examine = false;
    stage.extract = 0;
    stage.halo = 0;

    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setReduced(isReduced);
    if (isReduced) {
      stage.path = 0;
      return;
    }

    let cleanup = () => {};
    let raf = 0;

    (async () => {
      const [{ default: Lenis }, gsapMod, stMod] = await Promise.all([
        import("lenis"),
        import("gsap"),
        import("gsap/ScrollTrigger"),
      ]);
      const gsap = gsapMod.gsap ?? gsapMod.default;
      const ScrollTrigger = stMod.ScrollTrigger ?? stMod.default;
      gsap.registerPlugin(ScrollTrigger);

      const lenis = new Lenis({ lerp: 0.1 });
      lenis.on("scroll", ScrollTrigger.update);
      const ticker = (time: number) => lenis.raf(time * 1000);
      gsap.ticker.add(ticker);
      gsap.ticker.lagSmoothing(0);

      // plain proxy — GSAP never touches React state or the camera directly
      // Linear: every notch of the wheel moves the walk by the same amount (an
      // eased walk barely moved for the first notches after each station). The
      // softness comes from the path's own follow below and the camera's.
      const proxy = { path: 0 };
      const tl = gsap.timeline({ defaults: { ease: "none" }, paused: true });
      tl.to(proxy, { path: 1, duration: ARRIVAL });
      for (let i = 1; i <= 4; i++) {
        tl.to(proxy, { path: i + 0.0001, duration: HOLD });
        tl.to(proxy, { path: i + 1, duration: STATION - HOLD });
      }
      tl.to(proxy, { path: 5.0001, duration: HOLD });
      tl.to(proxy, { path: 6, duration: COLLECTION });

      // Back from a room the walk resumes at that ring's station (mid-hold),
      // not at the door; sent to #collection, it starts at the collection.
      // Timeline and scroll are put there before the scroll is bound to the
      // timeline, so the scrub has nothing to fly through.
      const back = rings.findIndex((r) => r.slug === stage.returnTo) + 1;
      stage.returnTo = null;
      const resume = window.location.hash === "#collection" ? 6 : back;
      const maxScroll = () => document.documentElement.scrollHeight - window.innerHeight;
      if (resume > 0) {
        const at = resume === 6 ? 1 : (ARRIVAL + (resume - 1) * STATION + HOLD / 2) / tl.duration();
        tl.progress(at);
        proxy.path = resume;
        stage.path = resume;
        // a fresh Lenis has not measured the page yet and would clamp to 0
        lenis.resize();
        window.scrollTo(0, at * maxScroll());
        lenis.scrollTo(at * maxScroll(), { immediate: true, force: true });
      }
      // the header's COLLECTION, clicked here: walk there
      const toCollection = () => lenis.scrollTo(maxScroll(), { duration: 2.4 });
      window.addEventListener(COLLECTION_EVENT, toCollection);
      const scrubbed = ScrollTrigger.create({
        animation: tl,
        trigger: document.documentElement,
        start: 0,
        end: "max",
        // no catch-up of its own: Lenis already smooths the wheel, and the
        // path and the camera each follow softly — a fourth lag on top made
        // the walk trail the hand by a second and more
        scrub: true,
      });

      /**
       * Seven of these panels are `fixed inset-0`. A viewport-sized layer at
       * opacity 0 still costs paint and compositing every frame, so park the
       * hidden ones with visibility and skip their style writes altogether —
       * at any moment only one or two are actually on screen.
       */
      const fade = (el: HTMLElement | null, o: number, y: number, hit?: number) => {
        if (!el) return;
        if (o <= 0.001) {
          if (el.style.visibility !== "hidden") {
            el.style.visibility = "hidden";
            el.style.opacity = "0";
            if (hit !== undefined) el.style.pointerEvents = "none";
          }
          return;
        }
        if (el.style.visibility === "hidden") el.style.visibility = "";
        el.style.opacity = String(o);
        el.style.transform = `translate3d(0,${y}px,0)`;
        if (hit !== undefined) {
          const pe = o > hit ? "auto" : "none";
          if (el.style.pointerEvents !== pe) el.style.pointerEvents = pe;
        }
      };

      let hotLive: boolean | null = null;
      let then = performance.now();

      const loop = (now: number) => {
        // by time, not by frame: at a low frame rate a per-frame step crawled
        const dt = Math.min(Math.max(now - then, 0), 100) / 1000;
        then = now;
        stage.path += (proxy.path - stage.path) * (1 - Math.exp(-dt * 6));
        const p = stage.path;
        stage.station = Math.round(p);

        // arrival title rises and fades as scroll begins
        const a = Math.max(0, 1 - p / 0.62);
        fade(arrival.current, a, (1 - a) * -60);

        for (let i = 0; i < 5; i++) {
          const d = Math.abs(p - (i + 1));
          const o = Math.max(0, 1 - d / 0.42);
          fade(labels.current[i] ?? null, o, (1 - o) * 42, 0.75);
        }

        const co = Math.max(0, Math.min(1, (p - 5.35) / 0.5));
        fade(collection.current, co, (1 - co) * 40, 0.6);

        if (hotspot.current) {
          const live = stage.hotspot.visible && p > 0.6 && p < 5.6;
          if (live !== hotLive) {
            hotLive = live;
            hotspot.current.style.visibility = live ? "" : "hidden";
            hotspot.current.style.opacity = live ? "1" : "0";
            hotspot.current.style.pointerEvents = live ? "auto" : "none";
          }
          if (live) {
            // transform, not left/top — percentage insets invalidate layout on
            // every frame, and this runs inside the scroll loop
            hotspot.current.style.transform = `translate3d(calc(${stage.hotspot.x}vw - 50%),calc(${stage.hotspot.y}vh - 50%),0)`;
          }
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);

      let t: ReturnType<typeof setTimeout>;
      const onResize = () => {
        clearTimeout(t);
        t = setTimeout(() => ScrollTrigger.refresh(), 220);
      };
      window.addEventListener("resize", onResize);

      cleanup = () => {
        window.removeEventListener(COLLECTION_EVENT, toCollection);
        window.removeEventListener("resize", onResize);
        cancelAnimationFrame(raf);
        clearTimeout(t);
        scrubbed.kill();
        tl.kill();
        gsap.ticker.remove(ticker);
        lenis.destroy();
      };
    })();

    return () => {
      cleanup();
      cancelAnimationFrame(raf);
    };
  }, []);

  const enter = (slug: string) => navigate({ to: "/ring/$slug", params: { slug } });

  if (reduced) return <ReducedHome />;

  return (
    // one unit of scroll per unit of the walk: the page is the walk plus one screen
    <div style={{ height: `calc(${WALK} * ${UNIT} + 100vh)` }}>
      {/* STATION 0 — ARRIVAL */}
      <div
        ref={arrival}
        className="pointer-events-none fixed inset-0 z-20 flex flex-col items-center justify-center px-6 text-center"
      >
        <span className="reveal-mask">
          <span className="reveal-line mono" style={{ color: "var(--fog)" }}>
            SOLENNE
          </span>
        </span>
        <span className="reveal-mask mt-4">
          <span
            className="reveal-line display"
            style={{
              color: "var(--ink)",
              fontSize: "clamp(2.4rem, 9vw, 8rem)",
              animationDelay: "0.08s",
            }}
          >
            THE FIRST WATER
          </span>
        </span>
        <span className="reveal-mask mt-5">
          <span
            className="reveal-line editorial italic"
            style={{
              color: "var(--ink)",
              fontSize: "clamp(1.05rem,1.7vw,1.5rem)",
              animationDelay: "0.16s",
            }}
          >
            Five stones. Five rooms. One visit.
          </span>
        </span>
        <span className="reveal-mask mt-16">
          <span
            className="reveal-line mono"
            style={{ color: "var(--fog)", animationDelay: "0.24s" }}
          >
            SCROLL TO ENTER
          </span>
        </span>
        <span className="mt-4 block h-px w-12" style={{ background: "var(--glass)" }} />
        <span className="mono absolute left-6 top-24 md:left-8" style={{ color: "var(--fog)" }}>
          SOLENNE — HAUTE JOAILLERIE
        </span>
        <span className="mono absolute bottom-8 right-6 md:right-8" style={{ color: "var(--fog)" }}>
          ARCHIVE Nº 5
        </span>
      </div>

      {/* STATIONS I–V — the museum labels */}
      {rings.map((ring, i) => (
        <div
          key={ring.slug}
          ref={(el) => {
            labels.current[i] = el;
          }}
          className="fixed inset-0 z-20 flex items-end justify-center px-6 pb-20 opacity-0 md:items-center md:justify-start md:pb-0 md:pl-[8vw]"
        >
          <div className="w-full max-w-[34rem] md:w-auto">
            <span className="mono block" style={{ color: "var(--beryl)" }}>
              STATION {ring.numeral}
            </span>
            <div className="mt-4">
              <MuseumLabel ring={ring} />
            </div>
            <button
              className="mono mt-8 inline-block"
              style={{ color: "var(--ink)" }}
              onClick={() => enter(ring.slug)}
              onPointerEnter={() => hover("VIEW")}
              onPointerLeave={() => hover("")}
            >
              ENTER THE ROOM →
            </button>
          </div>
        </div>
      ))}

      {/* the focused ring itself is clickable */}
      <button
        ref={hotspot}
        aria-hidden="true"
        tabIndex={-1}
        className="fixed left-0 top-0 z-20 h-[26vmin] w-[26vmin] rounded-full opacity-0"
        style={{ willChange: "transform" }}
        onPointerEnter={() => hover("VIEW")}
        onPointerLeave={() => hover("")}
        onClick={() => {
          const i = Math.max(0, Math.min(4, Math.round(stage.path) - 1));
          enter(rings[i]!.slug);
        }}
      />

      {/* STATION VI — THE COLLECTION */}
      <div
        ref={collection}
        id="collection"
        className="fixed inset-0 z-20 flex flex-col justify-between px-6 py-24 opacity-0 md:px-10"
      >
        <div className="mx-auto max-w-[34rem] text-center">
          <h2 className="display" style={{ fontSize: "clamp(1.8rem,4vw,3.4rem)" }}>
            THE COLLECTION
          </h2>
          <p className="editorial mt-4 italic" style={{ color: "var(--ink)" }}>
            Every stone may be visited again. The house recommends unhurried returns.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-10 gap-y-6">
          {rings.map((ring) => (
            <Link
              key={ring.slug}
              to="/ring/$slug"
              params={{ slug: ring.slug }}
              className="group block text-center"
              onPointerEnter={() => hover("VIEW")}
              onPointerLeave={() => hover("")}
            >
              <span
                className="mono block transition-colors duration-500"
                style={{ color: "var(--fog)" }}
                onPointerEnter={(e) => (e.currentTarget.style.color = "var(--ink)")}
                onPointerLeave={(e) => (e.currentTarget.style.color = "var(--fog)")}
              >
                {ring.name}
              </span>
              <span className="editorial mt-1 block text-sm italic" style={{ color: "var(--fog)" }}>
                {ring.subtitle}
              </span>
            </Link>
          ))}
        </div>

        <div>
          <div className="h-px w-full" style={{ background: "var(--glass)" }} />
          <div
            className="mono flex flex-wrap justify-between gap-3 pt-4"
            style={{ color: "var(--fog)" }}
          >
            <span>© SOLENNE</span>
            <span>PLACE VENDÔME — BY APPOINTMENT</span>
            <Clock />
            <span>OF THE FIRST WATER</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** prefers-reduced-motion: no canvas, static room washes, every label readable. */
function ReducedHome() {
  return (
    <div className="px-6 py-32 md:px-16">
      <header className="mx-auto max-w-[60rem]">
        <p className="mono" style={{ color: "var(--fog)" }}>
          SOLENNE
        </p>
        <h1 className="display mt-4" style={{ fontSize: "clamp(2.4rem,7vw,6rem)" }}>
          THE FIRST WATER
        </h1>
        <p className="editorial mt-4 italic text-xl">Five stones. Five rooms. One visit.</p>
      </header>
      <div className="mx-auto mt-24 flex max-w-[60rem] flex-col gap-28">
        {rings.map((ring) => (
          <section key={ring.slug} className="relative">
            <div
              className="absolute -inset-x-10 -inset-y-16 -z-10"
              style={{
                background: `radial-gradient(60% 60% at 70% 40%, ${ring.atmosphere.room}, transparent 70%)`,
              }}
            />
            <span className="mono" style={{ color: "var(--beryl)" }}>
              STATION {ring.numeral}
            </span>
            <div className="mt-4">
              <MuseumLabel ring={ring} />
            </div>
            <Link
              to="/ring/$slug"
              params={{ slug: ring.slug }}
              className="mono mt-8 inline-block"
              style={{ color: "var(--ink)" }}
            >
              ENTER THE ROOM →
            </Link>
          </section>
        ))}
      </div>
      <div className="mx-auto mt-32 max-w-[60rem]">
        <div className="h-px w-full" style={{ background: "var(--glass)" }} />
        <div
          className="mono flex flex-wrap justify-between gap-3 pt-4"
          style={{ color: "var(--fog)" }}
        >
          <span>© SOLENNE</span>
          <span>PLACE VENDÔME — BY APPOINTMENT</span>
          <Clock />
          <span>OF THE FIRST WATER</span>
        </div>
      </div>
    </div>
  );
}
