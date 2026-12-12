import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";

import { rings } from "@/data/rings";
import { stage } from "@/lib/stage";
import { Experience, JEWEL_ENV_RES } from "./Experience";
import { prebuildRings, STONE_LIFT } from "./RingModel";
import { shaderMaterialsIn, warmTargets } from "./warm";

const ID = new THREE.Quaternion();
const qa = new THREE.Quaternion();
const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();
/** the examine eye looks a little down onto the ring, from the visitor's side */
const EYE_DIR = new THREE.Vector3(0.22, 0.42, 2).normalize();
type View = "RING" | "DIAMOND" | "BOTH";
/** closest approach per view: near enough to read the claws, not inside them */
const MIN_DIST: Record<View, number> = { RING: 0.95, DIAMOND: 0.6, BOTH: 1.0 };
/** radius of what each view shows, around its pivot (world units) */
const EXTENT: Record<View, number> = { RING: 0.78, DIAMOND: 0.5, BOTH: 0.86 };

/**
 * The canvas pixel ratio: [floor, ceiling]. PerformanceMonitor walks between
 * them in 0.25 steps.
 *
 * Desktop: the screen's own density, up to 1.5, down to 1. (1.5 on a 1×
 * 1080p screen costs an iGPU its 60 fps while scrolling.)
 * Phones are 2–3× screens. A fixed 1–1.25 left every rendered pixel 2–3
 * device pixels wide, the blocky "1997" look. So a phone stays close to its
 * own density: up to 2, never below 1.5 (or the screen's own, if lower).
 */
function pixelRatioRange(mobile: boolean): [number, number] {
  const device = window.devicePixelRatio || 1;
  if (!mobile) return [1, THREE.MathUtils.clamp(device, 1, 1.5)];
  return [Math.min(device, 1.5), Math.min(device, 2)];
}

/** where the examine pivot sits above a ring's origin, by view (world units) */
function pivotFor(view: View, extract: number) {
  const ring = 0.2; // the ring's visual centre, stone seated
  const stone = STONE_LIFT + extract * 0.68; // the stone, risen out of its seat
  return view === "RING"
    ? ring
    : view === "DIAMOND"
      ? stone
      : THREE.MathUtils.lerp(ring, (ring + stone) / 2, extract);
}

/** a distance that frames the view whole, on any screen shape */
function fitDistance(view: View, camera: THREE.PerspectiveCamera) {
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.min(1, camera.aspect);
  return (EXTENT[view] / t) * 1.12;
}

/**
 * Examine mode: the ring in the hand.
 *
 * One finger (or the mouse) turns the ring itself, freely, about the screen's
 * own axes — over the top, underneath, any way at all — so the studio light
 * runs across the gold and through the stone as when a ring is turned in the
 * fingers. Pinch or the wheel to come close; two fingers also twist it and
 * slide it about, as on a map; right-drag pans; a double tap sets it back.
 */
function ExamineControls({ slug }: { slug: string | null }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const ring = rings.find((r) => r.slug === slug) ?? rings[0]!;
  const st = useRef({
    dist: fitDistance(stage.view, camera),
    goalDist: fitDistance(stage.view, camera),
    view: stage.view as View,
    pan: new THREE.Vector3(),
    goalPan: new THREE.Vector3(),
    /** angular velocity, world axis × rad/s, for the throw */
    spin: new THREE.Vector3(),
    resetting: false,
    /** when to give the ring a small unprompted turn — "this one moves" */
    nudgeAt: performance.now() + 900,
    look: new THREE.Vector3(),
    entered: false,
  });

  useEffect(() => {
    const el = gl.domElement;
    const s = st.current;
    const pointers = new Map<number, { x: number; y: number }>();
    let last = 0;
    let lastTap = 0;
    let travel = 0;
    let panning = false;

    const axes = () => {
      camera.updateMatrixWorld();
      const right = va.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const up = vb.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const fwd = vc.setFromMatrixColumn(camera.matrixWorld, 2).normalize().negate();
      return { right, up, fwd };
    };
    /** world units per screen pixel at the pivot */
    const perPixel = () =>
      (2 * s.dist * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / el.clientHeight;

    const turnBy = (dx: number, dy: number, dt: number, fling = true) => {
      const { right, up } = axes();
      const k = 2.8 / Math.max(320, Math.min(el.clientWidth, el.clientHeight));
      stage.turn.premultiply(qa.setFromAxisAngle(up, dx * k));
      stage.turn.premultiply(qa.setFromAxisAngle(right, dy * k));
      stage.turn.normalize();
      s.nudgeAt = 0;
      if (!fling) return;
      // the throw: a smoothed estimate of how fast it was turning, capped so
      // a flick carries it on a little, never over onto its back
      const w = up
        .multiplyScalar(dx * k)
        .addScaledVector(right, dy * k)
        .divideScalar(Math.max(dt, 1 / 60));
      s.spin.lerp(w, 0.35).clampLength(0, 2.6);
    };
    const panBy = (dx: number, dy: number) => {
      const { right, up } = axes();
      const k = perPixel();
      s.goalPan.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
      s.goalPan.clampLength(0, 0.9);
    };
    const zoomBy = (f: number) => {
      s.goalDist = THREE.MathUtils.clamp(
        s.goalDist * f,
        MIN_DIST[stage.view],
        fitDistance(stage.view, camera) * 1.8,
      );
    };
    const pair = () => {
      const [a, b] = [...pointers.values()];
      return {
        span: Math.hypot(b!.x - a!.x, b!.y - a!.y),
        angle: Math.atan2(b!.y - a!.y, b!.x - a!.x),
        mx: (a!.x + b!.x) / 2,
        my: (a!.y + b!.y) / 2,
      };
    };
    let prevPair: ReturnType<typeof pair> | null = null;

    const down = (e: PointerEvent) => {
      s.nudgeAt = 0;
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      s.spin.set(0, 0, 0);
      s.resetting = false;
      travel = 0;
      last = performance.now();
      panning = e.pointerType === "mouse" && (e.button === 2 || e.shiftKey);
      prevPair = pointers.size === 2 ? pair() : null;
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      travel += Math.abs(dx) + Math.abs(dy);
      if (pointers.size === 1) {
        p.x = e.clientX;
        p.y = e.clientY;
        if (panning) panBy(dx, dy);
        else turnBy(dx, dy, dt);
        return;
      }
      p.x = e.clientX;
      p.y = e.clientY;
      if (pointers.size !== 2) return;
      const q = pair();
      if (prevPair) {
        if (q.span > 10 && prevPair.span > 10) zoomBy(prevPair.span / q.span);
        // a twist turns it about the line of sight
        let da = q.angle - prevPair.angle;
        if (da > Math.PI) da -= Math.PI * 2;
        if (da < -Math.PI) da += Math.PI * 2;
        const { fwd } = axes();
        stage.turn.premultiply(qa.setFromAxisAngle(fwd, da)).normalize();
        panBy(q.mx - prevPair.mx, q.my - prevPair.my);
      }
      prevPair = q;
    };
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      prevPair = pointers.size === 2 ? pair() : null;
      // a finger lifted from a pinch: no throw, and don't jump
      if (pointers.size === 1) s.spin.set(0, 0, 0);
      if (performance.now() - last > 80) s.spin.set(0, 0, 0);
      if (pointers.size === 0 && travel < 6) {
        const now = performance.now();
        if (now - lastTap < 320) {
          s.resetting = true;
          s.goalDist = fitDistance(stage.view, camera);
          s.goalPan.set(0, 0, 0);
          s.spin.set(0, 0, 0);
          lastTap = 0;
        } else lastTap = now;
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // keep the page (and its smooth scroller) still
      e.stopPropagation();
      s.nudgeAt = 0;
      // A touchpad pinch arrives as ctrl + wheel, and a mouse wheel in whole
      // notches: both zoom. A two-finger swipe on a touchpad arrives as fine,
      // often sideways deltas — that turns the ring, as dragging does.
      const notch =
        e.deltaMode !== 0 ||
        (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
      if (e.ctrlKey) zoomBy(Math.exp(THREE.MathUtils.clamp(e.deltaY, -40, 40) * 0.012));
      else if (notch) zoomBy(Math.exp(THREE.MathUtils.clamp(e.deltaY, -120, 120) * 0.0016));
      else {
        s.spin.set(0, 0, 0);
        turnBy(-e.deltaX, -e.deltaY, 1 / 60, false);
      }
    };
    const noMenu = (e: Event) => e.preventDefault();
    const noGesture = (e: Event) => e.preventDefault();

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("contextmenu", noMenu);
    // old iOS Safari page-zoom
    el.addEventListener("gesturestart", noGesture);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("contextmenu", noMenu);
      el.removeEventListener("gesturestart", noGesture);
    };
  }, [gl, camera]);

  useFrame((_, delta) => {
    const s = st.current;
    const dt = Math.min(delta, 0.05);

    // the throw, slowing as a ring does in the fingers
    const w = s.spin.length();
    if (w > 0.02) {
      stage.turn
        .premultiply(qa.setFromAxisAngle(va.copy(s.spin).divideScalar(w), w * dt))
        .normalize();
      s.spin.multiplyScalar(Math.exp(-dt * 5));
    }
    if (s.nudgeAt && performance.now() > s.nudgeAt) {
      // untouched since it opened: a slow quarter-turn's start, then it settles
      s.spin.set(0, 1.7, 0);
      s.nudgeAt = 0;
    }
    if (s.resetting) {
      stage.turn.slerp(ID, 1 - Math.exp(-dt * 5));
      if (stage.turn.angleTo(ID) < 0.002) s.resetting = false;
    }

    // the pivot follows the view toggle and the stone's rise; a new view is
    // framed afresh
    const goalPivot = pivotFor(stage.view, stage.extract);
    stage.pivot = THREE.MathUtils.lerp(stage.pivot, goalPivot, 1 - Math.exp(-dt * 6));
    if (s.view !== stage.view) {
      s.view = stage.view;
      s.goalDist = fitDistance(stage.view, camera);
      s.goalPan.set(0, 0, 0);
    }

    const k = 1 - Math.exp(-dt * 9);
    s.dist = THREE.MathUtils.lerp(s.dist, s.goalDist, k);
    s.pan.lerp(s.goalPan, k);

    const target = vb
      .set(ring.position[0], ring.position[1] + stage.pivot, ring.position[2])
      .add(s.pan);
    const goal = vc.copy(EYE_DIR).multiplyScalar(s.dist).add(target);
    if (!s.entered) {
      // fly in from wherever the room left the camera, still looking its way
      camera.getWorldDirection(va);
      s.look.copy(camera.position).addScaledVector(va, camera.position.distanceTo(target));
      s.entered = true;
    }
    const fly = 1 - Math.exp(-dt * 7);
    camera.position.lerp(goal, fly);
    s.look.lerp(target, fly);
    camera.lookAt(s.look);
    stage.examineFocus = camera.position.distanceTo(s.look);
  });

  useEffect(
    () => () => {
      stage.examineFocus = 0;
    },
    [],
  );

  return null;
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
        pmrem._setSize(JEWEL_ENV_RES);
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
    // the post stack: every pass draws into the composer's buffers but the
    // last, which draws to the screen (another key: output colour space)
    const toTarget = new THREE.Scene();
    const toScreen = new THREE.Scene();
    const tri = new THREE.BufferGeometry()
      .setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(9), 3))
      .setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(6), 2));
    for (const pass of (warmTargets.composer?.passes ?? []) as {
      renderToScreen?: boolean;
      fullscreenMaterial?: THREE.Material | null;
    }[]) {
      for (const m of shaderMaterialsIn(pass)) {
        const last = pass.renderToScreen && m === pass.fullscreenMaterial;
        const mesh = new THREE.Mesh(tri, m);
        mesh.frustumCulled = false;
        (last ? toScreen : toTarget).add(mesh);
      }
    }
    const onScreen = <T,>(fn: () => T): T => {
      const prev = gl.getRenderTarget();
      gl.setRenderTarget(null);
      try {
        return fn();
      } finally {
        gl.setRenderTarget(prev);
      }
    };

    compiled = compiled
      .then(() =>
        Promise.all([
          intoTarget(() => gl.compileAsync(scene, camera)),
          // the studio's own scene, drawn only into the env cubes (no lights)
          warmTargets.studio && intoTarget(() => gl.compileAsync(warmTargets.studio!, camera)),
          warmTargets.shadow && intoTarget(() => gl.compileAsync(warmTargets.shadow!, camera)),
          intoTarget(() => gl.compileAsync(toTarget, camera)),
          onScreen(() => gl.compileAsync(toScreen, camera)),
        ]),
      )
      .then(async () => {
        // A program's first use reads back its link log and uniform table —
        // a synchronous round trip to the GPU process. On the first frame
        // each one waited behind the env captures and the PMREM filter
        // (~20 ms apiece, ~0.4 s in all, in one block); done here they cost
        // less, and two per task keeps every task under the 50 ms mark.
        const programs = (gl.info.programs ?? []) as unknown as {
          getUniforms(): unknown;
          getAttributes(): unknown;
        }[];
        for (let i = 0; i < programs.length; i++) {
          programs[i]!.getUniforms();
          programs[i]!.getAttributes();
          if (i % 2 === 1) await new Promise((r) => setTimeout(r, 0));
        }
      })
      .catch(() => {});
    // ours can go once the renderer's generator holds the program too
    compiled.finally(() => {
      pmrem.dispose();
      quad.dispose();
      tri.dispose();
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
  /** ring geometry built (in small tasks) — the scene mounts after it */
  const [built, setBuilt] = useState(false);
  const [reduced, setReduced] = useState(false);
  /** pixel ratio, walked down by PerformanceMonitor when the GPU can't hold 60 */
  const [dpr, setDpr] = useState(2);
  const [[dprFloor, dprCeiling], setDprRange] = useState<[number, number]>([1, 1.5]);
  const canvasDpr = THREE.MathUtils.clamp(dpr, dprFloor, dprCeiling);
  /**
   * PerformanceMonitor counts every incline as a flip, even one at the
   * ceiling that changes nothing, so its own `flipflops` fallback fired ~10 s
   * into any smooth visit and dropped the canvas to its lowest ratio for good.
   * Only real changes count here: after three reversals the ratio settles on
   * the lower of the two it was swinging between.
   */
  const tune = useRef({ dir: 0, reversals: 0, locked: false });
  const stepDpr = (dir: 1 | -1) => {
    const t = tune.current;
    const next = THREE.MathUtils.clamp(canvasDpr + dir * 0.25, dprFloor, dprCeiling);
    if (t.locked || next === canvasDpr) return;
    if (t.dir !== 0 && t.dir !== dir && ++t.reversals >= 3) {
      t.locked = true;
      if (dir > 0) return;
    }
    t.dir = dir;
    setDpr(next);
  };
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
      setDprRange(pixelRatioRange(mq.matches));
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
    let live = true;
    prebuildRings(rings).then(() => live && setBuilt(true));
    const fonts = (document as any).fonts?.ready ?? Promise.resolve();
    fonts.then(() => setTimeout(() => setVisible(true), 120));

    return () => {
      live = false;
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
        dpr={canvasDpr}
        frameloop={warm ? "always" : "never"}
        performance={{ min: 0.5 }}
        gl={{ antialias: false, alpha: false, powerPreference: "high-performance" }}
        camera={{ position: [0, 0.4, 9], fov: 38, near: 0.1, far: 60 }}
      >
        {/* the post stack is fillrate-bound — on a weak GPU, drop pixels
            before dropping frames, and stop probing once it settles */}
        <PerformanceMonitor onDecline={() => stepDpr(-1)} onIncline={() => stepDpr(1)} />

        {built && (
          <Experience mobile={mobile} mode={view.mode} slug={view.slug} station={view.station} />
        )}
        {built && examine && <ExamineControls slug={view.slug} />}
        {built && !warm && <Warmup onReady={onWarm} />}
      </Canvas>
    </div>
  );
}
