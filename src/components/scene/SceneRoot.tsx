import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, PerformanceMonitor } from "@react-three/drei";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import { rings } from "@/data/rings";
import { stage } from "@/lib/stage";
import { ENV_RES, Experience } from "./Experience";
import { STONE_LIFT } from "./RingModel";

/**
 * Examine mode: orbit around the ring that the room route is showing, not the
 * world origin. Sets the camera on entry so the subject is framed.
 */
function ExamineControls({ slug }: { slug: string | null }) {
  const camera = useThree((s) => s.camera);
  const target = useMemo(() => {
    const ring = rings.find((r) => r.slug === slug) ?? rings[0]!;
    // the risen stone (it lifts 1.1 ring units = 0.68 world out of its seat)
    return new THREE.Vector3(
      ring.position[0],
      ring.position[1] + STONE_LIFT + stage.extract * 0.65,
      ring.position[2] + 0.2,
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
 * Compile every program in the scene before the first frame, off the main
 * thread where the driver allows it (KHR_parallel_shader_compile). Drawn cold,
 * the diamond's facet-tracing shader is compiled synchronously — on ANGLE/D3D
 * that is a stall of most of a second right as the page becomes interactive.
 *
 * The worst offender is three's own PMREM filter: the first time a standard
 * material meets scene.environment, the renderer builds the prefiltered map
 * on the spot, compiling its GGX shader synchronously (~0.4 s cold). So that
 * filter is compiled first, by a generator of our own sized like the env
 * cube — same defines, same program-cache key — and the renderer's internal
 * generator then finds the program ready.
 *
 * Everything here is drawn into render targets (the composer's buffer, the
 * PMREM's), and a program's cache key carries output colour space and tone
 * mapping, so compile against a target too, or the first frame compiles all
 * of it again.
 */
type PmremInternals = THREE.PMREMGenerator & {
  _setSize(cubeSize: number): void;
  _allocateTargets(): THREE.WebGLRenderTarget;
  _ggxMaterial: THREE.ShaderMaterial;
  _cubemapMaterial: THREE.ShaderMaterial;
};

function Warmup({ onReady }: { onReady: () => void }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);

  useEffect(() => {
    let live = true;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const intoTarget = <T,>(fn: () => T): T => {
      const prev = gl.getRenderTarget();
      gl.setRenderTarget(rt);
      try {
        return fn();
      } finally {
        gl.setRenderTarget(prev);
      }
    };

    const pmrem = new THREE.PMREMGenerator(gl) as PmremInternals;
    const filters = new THREE.Group();
    // "has a position attribute" is in the key too — the PMREM's quads do
    const quad = new THREE.BufferGeometry().setAttribute(
      "position",
      new THREE.Float32BufferAttribute(new Float32Array(9), 3),
    );
    let compiled: Promise<unknown>;
    try {
      intoTarget(() => {
        pmrem._setSize(ENV_RES);
        pmrem._allocateTargets().dispose();
        pmrem.compileCubemapShader();
      });
      for (const m of [pmrem._ggxMaterial, pmrem._cubemapMaterial]) {
        filters.add(new THREE.Mesh(quad, m));
      }
      // on their own, not into the scene: light counts are in the cache key,
      // and the PMREM renders its quads with no lights at all
      compiled = intoTarget(() => gl.compileAsync(filters, camera));
    } catch {
      // three's internals moved — skip straight to the scene
      compiled = Promise.resolve();
    }
    compiled = compiled
      .then(() => intoTarget(() => gl.compileAsync(scene, camera)))
      .catch(() => {});
    // ours can go once the renderer's generator holds the program too
    compiled.finally(() => {
      pmrem.dispose();
      quad.dispose();
      rt.dispose();
    });

    // never hold the scene back for long, whatever the driver does
    const cap = new Promise((r) => setTimeout(r, 4000));
    Promise.race([compiled, cap]).then(() => {
      if (live) onReady();
    });
    return () => {
      live = false;
    };
  }, [gl, scene, camera, onReady]);

  return null;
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
  /** programs compiled — until then the canvas neither draws nor shows */
  const [warm, setWarm] = useState(false);
  const onWarm = useCallback(() => setWarm(true), []);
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
        opacity: visible && warm ? 1 : 0,
        pointerEvents: examine ? "auto" : "none",
        touchAction: examine ? "none" : undefined,
      }}
      aria-hidden="true"
    >
      <Canvas
        dpr={Math.min(dpr, mobile ? 1.25 : 1.5)}
        frameloop={warm ? "always" : "never"}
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
        {!warm && <Warmup onReady={onWarm} />}
      </Canvas>
    </div>
  );
}
