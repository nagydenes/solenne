import { Lightformer } from "@react-three/drei";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { memo, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";

import { rings, PORCELAIN } from "@/data/rings";
import { keyframes, roomKeyframe, stage } from "@/lib/stage";
import { jewelEnv } from "./metal";
import { Particles } from "./Particles";
import { RingModel, STONE_LIFT } from "./RingModel";
import { SoftDofEffect } from "./SoftDof";
import { warmTargets } from "./warm";
import { FloorShadow, type FloorShadowApi } from "./FloorShadow";

/**
 * How far below its station a ring's floor lies. The rings' lowest points sit
 * 0.50–0.62 below the station (with the turn) and Float bobs them ±0.08, so
 * at its lowest a ring all but touches: the shadow sharpens and darkens as it
 * sinks and softens as it rises, which is what makes it read as hovering.
 */
const FLOOR_DROP = 0.72;

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const look = new THREE.Vector3();
const roomColor = new THREE.Color(PORCELAIN);
const roomTarget = new THREE.Color(PORCELAIN);
const accentTarget = new THREE.Color("#9FB4D8");
const tmpColor = new THREE.Color();
/** scratch for the crossfades — allocating Colors inside useFrame churns the GC */
const altColor = new THREE.Color();
const DARK_WASH = new THREE.Color("#BEC0BC");
const fillSaved = new THREE.Color();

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
  return {
    pos: tmpA,
    look: [lx, ly, lz] as const,
    focus: THREE.MathUtils.lerp(a.focus, b.focus, t),
  };
}

/** env cube edge — sharp enough for facet glints, cheap since it rarely renders */
export const ENV_RES = 128;
/**
 * the metal's own cube: polished gold is a mirror, and up close in a room a
 * 128 cube's prefiltered reflections went soft and blocky
 */
export const JEWEL_ENV_RES = 256;

/**
 * The studio's walls: a soft porcelain tent, bright overhead and falling to a
 * dark floor. Without it the cube is black between the lightformers, and gold
 * and diamond alike read as black glass in a white room.
 */
const backdropMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  toneMapped: false,
  uniforms: {
    gain: { value: 1 },
    top: { value: new THREE.Color(0.92, 0.9, 0.86) },
    horizon: { value: new THREE.Color(0.52, 0.53, 0.52) },
    ground: { value: new THREE.Color(0.035, 0.034, 0.032) },
  },
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float gain;
    uniform vec3 top;
    uniform vec3 horizon;
    uniform vec3 ground;
    varying vec3 vDir;
    void main() {
      float y = normalize(vDir).y;
      vec3 c = y > 0.0 ? mix(horizon, top, smoothstep(0.0, 0.85, y)) : mix(horizon, ground, smoothstep(0.0, 0.35, -y));
      gl_FragColor = vec4(c * gain, 1.0);
    }`,
});

/**
 * The lighting rig, memoised: a portal scene of lightformers captured into a
 * cube that becomes scene.environment (gold reflections, and everything the
 * diamonds see).
 *
 * drei's <Environment frames={Infinity}> re-captured it on every frame — six
 * face renders plus a PMREM rebuild, half of all draw calls — although it only
 * changes while the accent / key light are crossfading. Here it is captured
 * only when those colours have actually moved, at most every other frame.
 */
const Studio = memo(function Studio({
  keyLight,
  accent,
}: {
  keyLight: RefObject<any>;
  accent: RefObject<any>;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const [virtual] = useState(() => new THREE.Scene());
  const [rig] = useState(() => {
    const fbo = new THREE.WebGLCubeRenderTarget(ENV_RES);
    fbo.texture.type = THREE.HalfFloatType;
    return { fbo, camera: new THREE.CubeCamera(0.1, 100, fbo) };
  });
  const [metalRig] = useState(() => {
    const fbo = new THREE.WebGLCubeRenderTarget(JEWEL_ENV_RES);
    fbo.texture.type = THREE.HalfFloatType;
    // before the rings render: their metal is created with it
    jewelEnv.map = fbo.texture;
    return { fbo, camera: new THREE.CubeCamera(0.1, 100, fbo) };
  });
  const [softbox] = useState(
    () =>
      new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false, side: THREE.DoubleSide }),
  );
  const extras = useRef<THREE.Group>(null);
  const fill = useRef<any>(null);
  const last = useRef(new Float32Array(6).fill(-1));
  const frame = useRef(0);

  useLayoutEffect(() => {
    scene.environment = rig.fbo.texture;
    jewelEnv.map = metalRig.fbo.texture;
    warmTargets.studio = virtual;
    return () => {
      if (warmTargets.studio === virtual) warmTargets.studio = null;
      scene.environment = null;
      if (jewelEnv.map === metalRig.fbo.texture) jewelEnv.map = null;
      rig.fbo.dispose();
      metalRig.fbo.dispose();
      softbox.dispose();
    };
  }, [scene, rig, metalRig, softbox, virtual]);

  useFrame(() => {
    const k = (keyLight.current?.material as THREE.MeshBasicMaterial | undefined)?.color;
    const a = (accent.current?.material as THREE.MeshBasicMaterial | undefined)?.color;
    if (!k || !a) return;
    frame.current++;
    const s = last.current;
    const first = s[0]! < 0;
    if (!first && frame.current % 2) return;
    const v = [k.r, k.g, k.b, a.r, a.g, a.b];
    let moved = first;
    for (let i = 0; i < 6 && !moved; i++)
      moved = Math.abs(v[i]! - s[i]!) > 0.004 * Math.max(1, v[i]!);
    if (!moved) return;
    // the tent dims with the key light (the room's DARK ↔ SUNLIGHT slider)
    const gain = Math.min(1.2, k.r / 2);
    backdropMaterial.uniforms["gain"]!.value = gain;
    rig.camera.update(gl, virtual);
    // the metal sees the same tent, plus the cards a jeweller's photographer
    // sets around it — the shape in a gold reflection is all in its darks
    const x = extras.current;
    const f = (fill.current?.material as THREE.MeshBasicMaterial | undefined)?.color;
    if (x && f) {
      softbox.color.setScalar(1.6 * gain);
      // gold mirrors the fill whole: a green floor made the band look patinated,
      // so the metal sees a warm grey bounce instead
      fillSaved.copy(f);
      f.setRGB(0.3, 0.28, 0.26).multiplyScalar(gain);
      x.visible = true;
      metalRig.camera.update(gl, virtual);
      x.visible = false;
      f.copy(fillSaved);
    }
    s.set(v);
  });

  return createPortal(
    <>
      <mesh scale={40} material={backdropMaterial}>
        <sphereGeometry args={[1, 32, 16]} />
      </mesh>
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
        ref={fill}
        form="rect"
        intensity={0.6}
        color="#2F6D5C"
        position={[0, -3, 1]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[8, 6, 1]}
      />
      {/* for the metal only (see useFrame): flags, the camera's own dark, and
          two softboxes behind the ring for a clean rim along the band */}
      <group ref={extras} visible={false}>
        <mesh position={[0, 0.6, 7]}>
          <planeGeometry args={[5.5, 3.4]} />
          <meshBasicMaterial color="#060606" toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[side * 3.3, 1, -0.7]} rotation={[0, (side * Math.PI) / 2, 0]}>
            <planeGeometry args={[1.3, 7]} />
            <meshBasicMaterial color="#050505" toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        ))}
        {[-1, 1].map((side) => (
          <mesh
            key={`box${side}`}
            position={[side * 2.4, 2.3, -4]}
            rotation={[0.45, side * -0.55, 0]}
            material={softbox}
          >
            <planeGeometry args={[2.6, 1.3]} />
          </mesh>
        ))}
      </group>
      {/* accent — lerps to the focused stone's atmosphere */}
      <Lightformer
        ref={accent}
        form="circle"
        intensity={1.1}
        color="#9FB4D8"
        position={[2.5, 2, -4]}
        scale={4}
      />
    </>,
    virtual,
  );
});

/**
 * The post stack, memoised. EffectComposer rebuilds its EffectPass — which
 * recompiles shaders — whenever its children change identity, so it must not
 * re-render when the station does, or every station boundary costs a hitch.
 * The focus pull lives here so nothing outside needs a handle on the pass.
 */
const Effects = memo(function Effects({ mobile }: { mobile: boolean }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const dof = useMemo(
    () => (mobile ? null : new SoftDofEffect(camera, { focusDist: 10, focusRange: 2.6 })),
    [camera, mobile],
  );
  useLayoutEffect(() => () => dof?.dispose(), [dof]);
  // the passes exist once the composer's own layout effect has run (before ours)
  const composer = useRef<{ passes: unknown[] } | null>(null);
  useLayoutEffect(() => {
    const c = composer.current;
    warmTargets.composer = c;
    return () => {
      if (warmTargets.composer === c) warmTargets.composer = null;
    };
  }, [dof]);

  useFrame(() => {
    if (dof) dof.focusDist = THREE.MathUtils.lerp(dof.focusDist, stage.focusWorld, 0.08);
  });

  return (
    <EffectComposer ref={composer as any} enableNormalPass={false} multisampling={0}>
      {dof ? (
        <>
          <primitive object={dof} dispose={null} />
          <Bloom intensity={0.2} luminanceThreshold={0.9} mipmapBlur />
        </>
      ) : (
        <Bloom intensity={0.2} luminanceThreshold={0.9} mipmapBlur />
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
  const shadow = useRef<FloorShadowApi>(null);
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

  useFrame((_, delta) => {
    // ---- pointer sway, always ----
    stage.smooth.x = THREE.MathUtils.lerp(stage.smooth.x, stage.pointer.x, 0.08);
    stage.smooth.y = THREE.MathUtils.lerp(stage.smooth.y, stage.pointer.y, 0.08);

    const idx = THREE.MathUtils.clamp(Math.round(stage.path) - 1, 0, 4);
    const active = rings[idx]!;

    // ---- camera ----
    if (stage.mode === "room" && stage.slug) {
      const ri = rings.findIndex((r) => r.slug === stage.slug);
      const k = roomKeyframe(Math.max(0, ri), mobile);
      // the camera rises with the stone, keeping it and the empty prongs in frame
      const rise = stage.extract * 1.1 * 0.62;
      goal.current.set(k.pos[0], k.pos[1] + rise, k.pos[2]);
      lookAt.current.set(k.look[0]!, k.look[1]! + rise * 1.45, k.look[2]!);
      stage.focus = k.focus;
    } else {
      const k = lerpKey(stage.path, mobile);
      goal.current.copy(k.pos);
      lookAt.current.set(k.look[0], k.look[1], k.look[2]);
      stage.focus = k.focus;
    }

    if (!stage.examine) {
      const sway = mobile ? 0 : 1;
      // 0.06 a frame at 60 fps, by time: per frame, a slow machine's camera
      // trailed the scroll by seconds
      const follow = 1 - Math.exp(-Math.min(delta, 0.1) * 3.7);
      camera.position.lerp(
        tmpB.set(
          goal.current.x + stage.smooth.x * 0.22 * sway,
          goal.current.y + stage.smooth.y * 0.14 * sway,
          goal.current.z,
        ),
        follow,
      );
      look.lerp(lookAt.current, follow);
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

    // ---- focus pull: view depth of whatever the camera is addressing ----
    const focusRing = subject ?? (stage.path <= 0.55 ? rings[0]! : null);
    if (stage.examine && stage.examineFocus > 0) {
      // the ring in the hand: focus where the visitor has brought it
      stage.focusWorld = stage.examineFocus;
    } else if (focusRing) {
      const rise = stage.mode === "room" ? stage.extract * 1.1 * 0.62 : 0;
      tmpC
        .set(
          focusRing.position[0],
          focusRing.position[1] + STONE_LIFT + rise,
          focusRing.position[2],
        )
        .applyMatrix4(camera.matrixWorldInverse);
      stage.focusWorld = Math.max(0.5, -tmpC.z);
    } else {
      // the collection overview keeps its authored (normalised) focus
      stage.focusWorld = camera.near + stage.focus * (camera.far - camera.near);
    }

    // ---- one floor shadow, carried to whichever ring is being addressed ----
    // (mounting it per ring meant new render targets on every station change)
    // The old ring's shadow fades out before the new one's fades in: moved
    // at once, it would vanish from under a ring still in view.
    const cast = subject ?? active;
    const fs = shadow.current;
    if (fs) {
      const caster = stations.current[rings.indexOf(cast)] ?? null;
      if (fs.caster !== caster && fs.caster && fs.strength > 0.005) {
        fs.strength = THREE.MathUtils.lerp(fs.strength, 0, 0.2);
      } else {
        fs.caster = caster;
        fs.center.set(cast.position[0], cast.position[1] - FLOOR_DROP, cast.position[2]);
        fs.strength = THREE.MathUtils.lerp(fs.strength, cast.atmosphere.shadow, 0.03);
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
          <group key={r.slug} position={r.position} ref={setStation[i]!}>
            <RingModel
              ring={r}
              focused={r.slug === focusedSlug}
              // deeper internal tracing only for the still stone in a room
              hiQuality={isSubject && !r.stone.dark}
              float={!isSubject}
              subject={isSubject}
              index={i}
            />
          </group>
        );
      })}

      <FloorShadow ref={shadow} />

      <Effects mobile={mobile} />
    </>
  );
});
