import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, PerformanceMonitor } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import { rings } from "@/data/rings";
import { stage } from "@/lib/stage";
import { Experience } from "./Experience";

/**
 * Examine mode: orbit around the ring that the room route is showing, not the
 * world origin. Sets the camera on entry so the subject is framed.
 */
function ExamineControls({ slug }: { slug: string | null }) {
  const camera = useThree((s) => s.camera);
  const target = useMemo(() => {
    const ring = rings.find((r) => r.slug === slug) ?? rings[0]!;
    return new THREE.Vector3(
      ring.position[0],
      ring.position[1] + stage.extract * 0.7,
      ring.position[2],
    );
  }, [slug]);

  useEffect(() => {
    camera.position.set(target.x + 0.4, target.y + 0.35, target.z + 2);
    camera.lookAt(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  return (
    <OrbitControls
      makeDefault
      target={target}
      enablePan={false}
      minDistance={1.1}
      maxDistance={3.2}
      minPolarAngle={(35 * Math.PI) / 180}
      maxPolarAngle={(110 * Math.PI) / 180}
      enableDamping
      dampingFactor={0.08}
    />
  );
}

/**
 * ONE persistent canvas. Mounted by the root layout, fixed behind the outlet,
 * never unmounted on navigation — the ring stays on screen while the camera flies.
 */
export default function SceneRoot() {
  const [mobile, setMobile] = useState(false);
  const [examine, setExamine] = useState(false);
  const [view, setView] = useState({ mode: stage.mode, slug: stage.slug, station: 0 });
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(false);
  /** ceiling, walked down by PerformanceMonitor when the GPU can't hold 60 */
  const [dpr, setDpr] = useState(1.5);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setReduced(true);
      stage.reduced = true;
      return;
    }
    const mq = window.matchMedia("(max-width: 767px)");
    const apply = () => {
      setMobile(mq.matches);
      stage.mobile = mq.matches;
    };
    apply();
    mq.addEventListener("change", apply);

    const onMove = (e: PointerEvent) => {
      stage.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      stage.pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    const id = window.setInterval(() => {
      setExamine(stage.examine);
      const station = Math.round(stage.path);
      setView((prev) =>
        prev.mode === stage.mode && prev.slug === stage.slug && prev.station === station
          ? prev
          : { mode: stage.mode, slug: stage.slug, station },
      );
    }, 140);
    const fonts = (document as any).fonts?.ready ?? Promise.resolve();
    fonts.then(() => setTimeout(() => setVisible(true), 120));

    return () => {
      mq.removeEventListener("change", apply);
      window.removeEventListener("pointermove", onMove);
      window.clearInterval(id);
    };
  }, []);

  if (reduced) return null;

  return (
    <div
      ref={wrap}
      className={`fixed inset-0 transition-opacity duration-[600ms] ${examine ? "z-30" : "z-0"}`}
      style={{
        opacity: visible ? 1 : 0,
        pointerEvents: examine ? "auto" : "none",
        touchAction: examine ? "none" : undefined,
      }}
      aria-hidden="true"
    >
      <Canvas
        dpr={Math.min(dpr, mobile ? 1.25 : 1.5)}
        performance={{ min: 0.5 }}
        gl={{ antialias: false, alpha: false, powerPreference: "high-performance" }}
        camera={{ position: [0, 0.4, 9], fov: 38, near: 0.1, far: 60 }}
      >
        {/* the post stack is fillrate-bound — on a weak GPU, drop pixels
            before dropping frames, and stop probing once it settles */}
        <PerformanceMonitor
          flipflops={3}
          onDecline={() => setDpr((d) => Math.max(1, d - 0.25))}
          onIncline={() => setDpr((d) => Math.min(1.5, d + 0.25))}
          onFallback={() => setDpr(1)}
        />

        <Experience mobile={mobile} mode={view.mode} slug={view.slug} station={view.station} />
        {examine && <ExamineControls slug={view.slug} />}
      </Canvas>
    </div>
  );
}
