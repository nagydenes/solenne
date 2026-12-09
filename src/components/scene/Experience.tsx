import { ContactShadows, Environment, Lightformer } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { Bloom, DepthOfField, EffectComposer } from "@react-three/postprocessing";
import { memo, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";

import { rings, PORCELAIN } from "@/data/rings";
import { keyframes, roomKeyframe, stage } from "@/lib/stage";
import { Particles } from "./Particles";
import { RingModel } from "./RingModel";

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const look = new THREE.Vector3();
const roomColor = new THREE.Color(PORCELAIN);
const roomTarget = new THREE.Color(PORCELAIN);
const accentTarget = new THREE.Color("#9FB4D8");
const tmpColor = new THREE.Color();
/** scratch for the crossfades — allocating Colors inside useFrame churns the GC */
const altColor = new THREE.Color();
const DARK_WASH = new THREE.Color("#BEC0BC");

function lerpKey(path: number, mobile: boolean) {
  const keys = keyframes(mobile);
  const clamped = THREE.MathUtils.clamp(path, 0, keys.length - 1);
  const i = Math.floor(clamped);
  const j = Math.min(i + 1, keys.length - 1);
  const t = clamped - i;
  const a = keys[i]!;
  const b = keys[j]!;
  tmpA.set(a.pos[0], a.pos[1], a.pos[2]).lerp(tmpB.set(b.pos[0], b.pos[1], b.pos[2]), t);
  const lx = THREE.MathUtils.lerp(a.look[0], b.look[0], t);
  const ly = THREE.MathUtils.lerp(a.look[1], b.look[1], t);
  const lz = THREE.MathUtils.lerp(a.look[2], b.look[2], t);
  return { pos: tmpA, look: [lx, ly, lz] as const, focus: THREE.MathUtils.lerp(a.focus, b.focus, t) };
}

/**
 * The lighting rig, memoised. <Environment> builds a portal scene and a cube
 * target; re-rendering it on every station change tears that down and back up.
 * The refs are stable objects, so memo holds across Experience renders.
 */
const Studio = memo(function Studio({
  keyLight,
  accent,
}: {
  keyLight: RefObject<any>;
  accent: RefObject<any>;
}) {
  return (
    <Environment resolution={32} frames={Infinity}>
      {/* bright daylight studio */}
      <Lightformer
        ref={keyLight}
        form="rect"
        intensity={2}
        color="#ffffff"
        position={[0, 5, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[10, 10, 1]}
      />
      {/* the classic jewelry striplights along the gold */}
      <Lightformer
        form="rect"
        intensity={3}
        color="#ffffff"
        position={[-3.5, 1, 2]}
        rotation={[0, Math.PI / 2, 0]}
        scale={[0.4, 6, 1]}
      />
      <Lightformer
        form="rect"
        intensity={3}
        color="#ffffff"
        position={[3.5, 1, 2]}
        rotation={[0, -Math.PI / 2, 0]}
        scale={[0.4, 6, 1]}
      />
      {/* low fill, faintly Beryl */}
      <Lightformer
        form="rect"
        intensity={0.6}
        color="#2F6D5C"
        position={[0, -3, 1]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[8, 6, 1]}
      />
      {/* accent — lerps to the focused stone's atmosphere */}
      <Lightformer
        ref={accent}
        form="circle"
        intensity={1.1}
        color="#9FB4D8"
        position={[2.5, 2, -4]}
        scale={4}
      />
    </Environment>
  );
});

/**
 * The post stack, memoised. EffectComposer rebuilds its EffectPass — which
 * recompiles shaders — whenever its children change identity, so it must not
 * re-render when the station does, or every station boundary costs a hitch.
 * The focus pull lives here so nothing outside needs a handle on the pass.
 */
const Effects = memo(function Effects({ mobile }: { mobile: boolean }) {
  const dof = useRef<any>(null);

  useFrame(() => {
    const cocm = dof.current?.cocMaterial ?? dof.current?.circleOfConfusionMaterial;
    if (!cocm) return;
    const u = cocm.uniforms?.focusDistance;
    if (u) u.value = THREE.MathUtils.lerp(u.value, stage.focus, 0.06);
    else if ("focusDistance" in cocm)
      cocm.focusDistance = THREE.MathUtils.lerp(cocm.focusDistance, stage.focus, 0.06);
  });

  return (
    <EffectComposer enableNormalPass={false} multisampling={0}>
      {mobile ? (
        <Bloom intensity={0.2} luminanceThreshold={0.9} mipmapBlur />
      ) : (
        <>
          <DepthOfField ref={dof} focusDistance={0.05} focalLength={0.055} bokehScale={3} />
          <Bloom intensity={0.2} luminanceThreshold={0.9} mipmapBlur />
        </>
      )}
    </EffectComposer>
  );
});

export const Experience = memo(function Experience({
  mobile,
  mode,
  slug,
  station,
}: {
  mobile: boolean;
  mode: "home" | "room";
  slug: string | null;
  station: number;
}) {
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const accent = useRef<any>(null);
  const keyLight = useRef<any>(null);
  const shadows = useRef<THREE.Group>(null);
  const shadowMat = useRef<THREE.MeshBasicMaterial | null>(null);
  const stations = useRef<(THREE.Group | null)[]>([]);
  const goal = useRef(new THREE.Vector3(0, 0.4, 9));
  const lookAt = useRef(new THREE.Vector3(-1.4, 0.3, -2));
  const frame = useRef(0);
  const roomHex = useRef("");

  const fog = useMemo(() => new THREE.Fog(PORCELAIN, 8, 34), []);
  scene.fog = fog;

  // Stable ref callbacks. Inline arrows are re-created every render, so React
  // detaches (null) and re-attaches each one — the cull loop then reads holes.
  const setStation = useMemo(
    () =>
      rings.map((_, i) => (el: THREE.Group | null) => {
        stations.current[i] = el;
      }),
    [],
  );

  useFrame(() => {
    // ---- pointer sway, always ----
    stage.smooth.x = THREE.MathUtils.lerp(stage.smooth.x, stage.pointer.x, 0.08);
    stage.smooth.y = THREE.MathUtils.lerp(stage.smooth.y, stage.pointer.y, 0.08);

    const idx = THREE.MathUtils.clamp(Math.round(stage.path) - 1, 0, 4);
    const active = rings[idx]!;

    // ---- camera ----
    if (stage.mode === "room" && stage.slug) {
      const ri = rings.findIndex((r) => r.slug === stage.slug);
      const k = roomKeyframe(Math.max(0, ri), mobile);
      goal.current.set(k.pos[0], k.pos[1], k.pos[2]);
      const rise = stage.extract * 1.1 * 0.62;
      lookAt.current.set(k.look[0]!, k.look[1]! + rise * 0.9, k.look[2]!);
      stage.focus = k.focus;
    } else {
      const k = lerpKey(stage.path, mobile);
      goal.current.copy(k.pos);
      lookAt.current.set(k.look[0], k.look[1], k.look[2]);
      stage.focus = k.focus;
    }

    if (!stage.examine) {
      const sway = mobile ? 0 : 1;
      camera.position.lerp(
        tmpB.set(
          goal.current.x + stage.smooth.x * 0.22 * sway,
          goal.current.y + stage.smooth.y * 0.14 * sway,
          goal.current.z,
        ),
        0.06,
      );
      look.lerp(lookAt.current, 0.06);
      camera.lookAt(look);
    }

    // ---- atmosphere crossfade (room tint + fog + page background) ----
    const tint = active.atmosphere.room;
    if (active.atmosphere.roomAlt) {
      const t = (Math.sin((performance.now() / 40000) * Math.PI * 2) + 1) / 2;
      roomTarget.set(tint).lerp(altColor.set(active.atmosphere.roomAlt), t);
    } else {
      roomTarget.set(tint);
    }
    if (stage.path < 0.55 || stage.path > 5.6) roomTarget.set(PORCELAIN);
    // the DARK end of the light slider is the only other darkening on the site
    if (stage.mode === "room") {
      roomTarget.lerp(DARK_WASH, (1 - stage.light) * 0.75);
    }
    roomColor.lerp(roomTarget, 0.03);
    scene.background = roomColor;
    fog.color.copy(roomColor);

    frame.current++;
    // Writing a custom property on :root invalidates style for the whole
    // document, so only do it when the colour has actually moved — once the
    // lerp settles this costs nothing.
    if (frame.current % 12 === 0) {
      const hex = roomColor.getHexString();
      if (hex !== roomHex.current) {
        roomHex.current = hex;
        document.documentElement.style.setProperty("--room", `#${hex}`);
      }
    }

    // ---- lights ----
    accentTarget.set(active.atmosphere.accent);
    const accentMat = accent.current?.material as THREE.MeshBasicMaterial | undefined;
    if (accentMat?.color) {
      const f = stage.mode === "room" ? 1.4 * (0.25 + stage.light) : 1.1;
      accentMat.color.lerp(tmpColor.copy(accentTarget).multiplyScalar(f), 0.03);
    }
    const keyMat = keyLight.current?.material as THREE.MeshBasicMaterial | undefined;
    if (keyMat?.color) {
      const i = stage.mode === "room" ? 0.35 + stage.light * 2.1 : 2;
      keyMat.color.lerp(tmpColor.setScalar(i), 0.04);
    }

    // ---- screen-space hotspot for the focused ring ----
    const subject =
      stage.mode === "room" && stage.slug
        ? rings.find((r) => r.slug === stage.slug)!
        : stage.path > 0.55 && stage.path < 5.6
          ? active
          : null;
    if (subject && frame.current % 3 === 0) {
      tmpB.set(subject.position[0], subject.position[1], subject.position[2]).project(camera);
      stage.hotspot.x = (tmpB.x * 0.5 + 0.5) * 100;
      stage.hotspot.y = (-tmpB.y * 0.5 + 0.5) * 100;
      stage.hotspot.visible = tmpB.z < 1;
    } else if (!subject) {
      stage.hotspot.visible = false;
    }

    // ---- one shadow catcher, carried to whichever ring is being addressed ----
    // (mounting it per ring meant new render targets on every station change)
    const cast = subject ?? active;
    const sg = shadows.current;
    if (sg) {
      sg.position.set(cast.position[0], cast.position[1] - 0.85, cast.position[2]);
      if (!shadowMat.current) {
        const plane = sg.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh | undefined;
        if (plane) shadowMat.current = plane.material as THREE.MeshBasicMaterial;
      }
      if (shadowMat.current) {
        shadowMat.current.opacity = THREE.MathUtils.lerp(
          shadowMat.current.opacity,
          cast.atmosphere.shadow,
          0.03,
        );
      }
    }

    // ---- cull rings the camera isn't near (huge win: fewer draw calls) ----
    if (frame.current % 10 === 0) {
      for (let i = 0; i < rings.length; i++) {
        const g = stations.current[i];
        if (!g) continue;
        const near =
          stage.mode === "room" && stage.slug
            ? rings[i]!.slug === stage.slug
            : Math.abs(stage.path - (i + 1)) < 1.7;
        g.visible = near;
      }
    }
  });

  const focusedSlug =
    mode === "room" && slug ? slug : rings[THREE.MathUtils.clamp(station - 1, 0, 4)]!.slug;

  return (
    <>
      <ambientLight intensity={0.55} />
      <Studio keyLight={keyLight} accent={accent} />

      <Particles count={mobile ? 40 : 80} />

      {rings.map((r, i) => {
        const isSubject = mode === "room" && r.slug === slug;
        return (
          <group key={r.slug} position={r.position} ref={setStation[i]}>
            <RingModel
              ring={r}
              focused={r.slug === focusedSlug}
              // Transmission re-renders the scene into its own buffer every
              // frame. Worth it for a still stone in a room; never worth it for
              // one flying past mid-scroll, where the frame budget is spent.
              hiQuality={isSubject && !r.stone.dark}
              float={!isSubject}
              subject={isSubject}
            />
          </group>
        );
      })}

      <ContactShadows
        ref={shadows}
        opacity={0.28}
        blur={2.4}
        scale={4}
        far={2}
        resolution={128}
        color="#16181A"
      />

      <Effects mobile={mobile} />
    </>
  );
});
