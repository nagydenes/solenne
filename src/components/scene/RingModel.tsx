import { Float } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import type { Ring } from "@/data/rings";
import { stage } from "@/lib/stage";
import { createDiamondMaterial } from "./DiamondMaterial";
import { accentStone, stoneGeometry, type AccentKind, type Cut } from "./marquise";
import { createMetal, jewelEnv } from "./metal";
import { BAND_TOP, buildSetting, castHead } from "./settings";

/** the whole ring's scale in the gallery */
const RING_SCALE = 0.62;
/** world height of the seated stone above a ring's origin — focus / orbit target */
export const STONE_LIFT = 0.8;
/** the crown leans toward the visitor, so the cut reads from eye level */
const TILT = 0.3;
/** a 2:1 marquise for a 4 ct stone, in ring units */
const BASE = { length: 1.36, width: 0.68 };
const UNTURNED = new THREE.Quaternion();
const pivot = new THREE.Vector3();
const pivotTurned = new THREE.Vector3();

/**
 * The accent stones, one shared traced material per shape: colourless, a
 * real diamond's fire, few bounces (they are a few pixels across).
 */
const accentMaterials = new Map<AccentKind, ReturnType<typeof createDiamondMaterial>>();
function accentMaterial(kind: AccentKind) {
  let m = accentMaterials.get(kind);
  if (!m) {
    m = createDiamondMaterial(accentStone(kind).planes);
    m.uniforms.bounces.value = 3;
    m.uniforms.dispersion.value = 0.02;
    m.uniforms.absorb.value = 0;
    accentMaterials.set(kind, m);
  }
  return m;
}

function Accents({ kind, matrices }: { kind: AccentKind; matrices: THREE.Matrix4[] }) {
  const scene = useThree((s) => s.scene);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const material = accentMaterial(kind);
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return; // this ring has no stones of this shape
    matrices.forEach((mx, i) => m.setMatrixAt(i, mx));
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [matrices]);
  useFrame(() => {
    material.uniforms.envMap.value = scene.environment;
  });
  if (!matrices.length) return null;
  return (
    <instancedMesh
      ref={mesh}
      args={[accentStone(kind).geometry, material, matrices.length]}
      frustumCulled={false}
    />
  );
}

type Props = {
  ring: Ring;
  /** the ring the camera is currently addressing */
  focused: boolean;
  /** extra internal bounces — the room's subject only */
  hiQuality: boolean;
  float?: boolean;
  /** this ring is the subject of a room route (extraction applies) */
  subject?: boolean;
  /** position in the collection; staggers each ring's resting angle */
  index?: number;
};

/** the stones are sized to their carat weight, within what one setting can hold */
const caratScale = (carat: string) =>
  THREE.MathUtils.clamp(Math.cbrt((parseFloat(carat) || 4.12) / 4.12), 0.86, 1.08);

const cutOf = (ring: Ring): Cut => ring.stone.cut ?? (ring.stone.dark ? "cabochon" : "brilliant");

/** a ring's stone and metalwork (cached — every call after the first is free) */
function ringParts(ring: Ring) {
  const cut = cutOf(ring);
  const size = caratScale(ring.carat);
  const dims = { length: BASE.length * size, width: BASE.width * size };
  const stone = stoneGeometry(cut, dims);
  // seat the culet just clear of the shank; a cabochon sits higher, on show
  const girdleY = BAND_TOP + (cut === "cabochon" ? 0.17 : 0.05) - stone.bottom;
  const setting = buildSetting({
    design: ring.setting.design,
    dims,
    girdleY,
    girdle: 0.028 * (dims.width / 2),
    stoneBottom: stone.bottom,
    cabochon: cut === "cabochon",
    planes: stone.planes,
    cut,
  });
  if (setting.round.length) accentStone("round");
  if (setting.marquise.length) accentStone("marquise");
  // the head's casting starts at once, in a worker
  void castHead(setting);
  return { stone, setting, girdleY };
}

/**
 * Build every ring's geometry ahead of the scene, one ring per task, so the
 * work never lands as one long block on the main thread.
 */
export async function prebuildRings(rings: Ring[]) {
  for (const r of rings) {
    ringParts(r);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * A marquise ring: the stone is a traced, faceted convex hull; the metal is one
 * merged mesh and the accent stones one instanced draw per shape. Geometry is
 * cached per design, cut and size, so the five rings share what they can.
 */
export function RingModel({
  ring,
  focused,
  hiQuality,
  float = true,
  subject = false,
  index = 0,
}: Props) {
  const scene = useThree((s) => s.scene);
  const group = useRef<THREE.Group>(null!);
  const stoneGroup = useRef<THREE.Group>(null!);
  const bandGroup = useRef<THREE.Group>(null!);
  const halo = useRef<THREE.Mesh>(null!);
  /** examine: the visitor's turn, about the pivot */
  const turn = useRef<THREE.Group>(null!);
  /** how far this ring's stone stands out of its claws, as drawn */
  const raised = useRef(0);

  const cut = cutOf(ring);
  const { stone, setting, girdleY } = useMemo(() => ringParts(ring), [ring]);
  // draw again when the cast head replaces the tubes
  const [, headCast] = useState(0);
  useEffect(() => {
    let live = true;
    castHead(setting).then((ok) => live && ok && headCast((n) => n + 1));
    return () => {
      live = false;
    };
  }, [setting]);

  const metal = useMemo(() => createMetal(ring.setting.metal), [ring.setting.metal]);
  useLayoutEffect(() => () => metal.dispose(), [metal]);
  // the head's fillets run out onto the band: where the two coincide the
  // head is drawn over it (same shader — only the depth offset differs)
  const headMetal = useMemo(() => {
    const m = createMetal(ring.setting.metal);
    m.polygonOffset = true;
    m.polygonOffsetFactor = -1;
    m.polygonOffsetUnits = -1;
    return m;
  }, [ring.setting.metal]);
  useLayoutEffect(() => () => headMetal.dispose(), [headMetal]);

  const diamond = useMemo(
    () => (cut === "cabochon" ? null : createDiamondMaterial(stone.planes)),
    [cut, stone],
  );
  useLayoutEffect(() => () => diamond?.dispose(), [diamond]);

  const tint = useMemo(() => new THREE.Color(ring.stone.tint), [ring.stone.tint]);
  const tintAlt = useMemo(
    () => new THREE.Color(ring.stone.tintAlt ?? ring.stone.tint),
    [ring.stone.tintAlt, ring.stone.tint],
  );

  if (diamond) {
    const u = diamond.uniforms;
    u.bounces.value = hiQuality ? 6 : 4;
    u.dispersion.value = ring.stone.chromaticAberration * 0.28; // ≈ ±0.02, a real diamond's spread
    u.absorb.value = ring.stone.absorb ?? 1.2;
    if (!ring.stone.tintAlt) u.tint.value.copy(tint);
  }

  // a different resting angle for each ring, so the walk never repeats a view
  useLayoutEffect(() => {
    group.current.rotation.y = 0.65 + index * 1.37;
  }, [index]);

  useFrame((state, dt) => {
    const g = group.current;
    if (!g) return;
    const d = Math.min(dt, 0.05);

    // continuous, unhurried rotation — jewelry never sits still
    const spin = subject && stage.examine ? 0 : 0.1;
    g.rotation.y += spin * d;

    // tilt toward the visitor, plus pointer sway on the focused ring only
    // (not while the visitor has it in hand — the drag would sway it too)
    const sway = focused && !stage.examine;
    const target = TILT + (sway ? stage.smooth.y * 0.14 : 0);
    g.rotation.x = THREE.MathUtils.lerp(g.rotation.x, target, 0.06);
    g.rotation.z = THREE.MathUtils.lerp(g.rotation.z, sway ? stage.smooth.x * 0.06 : 0, 0.06);

    // examine: turned in the hand about the pivot; settles back when let go
    const tg = turn.current;
    if (subject) {
      if (!stage.examine) stage.turn.slerp(UNTURNED, 1 - Math.exp(-d * 4));
      tg.quaternion.copy(stage.turn);
      pivot.set(0, stage.pivot, 0);
      tg.position.copy(pivot).sub(pivotTurned.copy(pivot).applyQuaternion(tg.quaternion));
    } else if (tg.position.y !== 0 || tg.quaternion.w !== 1) {
      tg.quaternion.identity();
      tg.position.set(0, 0, 0);
    }

    if (diamond) {
      diamond.uniforms.envMap.value = scene.environment;
      // chameleon: the only stone whose daylight will not hold still
      if (ring.stone.tintAlt) {
        const t = (Math.sin((state.clock.elapsedTime / 40) * Math.PI * 2) + 1) / 2;
        diamond.uniforms.tint.value.copy(tint).lerp(tintAlt, t);
      }
    }

    // the studio's jewellery cube, and one long glint as the camera closes
    if (metal.envMap !== jewelEnv.map) metal.envMap = headMetal.envMap = jewelEnv.map;
    metal.envMapIntensity = headMetal.envMapIntensity = THREE.MathUtils.lerp(
      metal.envMapIntensity,
      1 + (focused ? stage.glint * 0.35 : 0),
      0.08,
    );

    // extraction: the stone rises out of its prongs, turns its length across
    // the view and lifts its crown to the visitor, so the navette reads whole
    // Once the room is left (often mid-descent) the stone settles back on its
    // own — it must never be left hanging where the room last put it.
    const e = subject
      ? stage.extract
      : raised.current < 1e-4
        ? 0
        : THREE.MathUtils.lerp(raised.current, 0, 1 - Math.exp(-d * 5));
    if (e !== raised.current || subject) {
      raised.current = e;
      stoneGroup.current.position.y = girdleY + e * 1.1;
      stoneGroup.current.rotation.y = e * (Math.PI / 2);
      stoneGroup.current.rotation.x = e * 0.85;
    }
    if (halo.current) {
      const h = subject ? stage.halo : 0;
      const m = halo.current.material as THREE.Material;
      if (m.opacity !== h * 0.2) {
        m.opacity = h * 0.2;
        halo.current.scale.setScalar(1 + h * 0.5);
      }
    }

    // view toggle in examine mode
    const wantBand = stage.view !== "DIAMOND" || !subject;
    const wantStone = stage.view !== "RING" || !subject;
    bandGroup.current.scale.setScalar(
      THREE.MathUtils.lerp(bandGroup.current.scale.x, wantBand ? 1 : 0.001, 0.12),
    );
    stoneGroup.current.scale.setScalar(
      THREE.MathUtils.lerp(stoneGroup.current.scale.x, wantStone ? 1 : 0.001, 0.12),
    );
  });

  return (
    <Float
      speed={0.6}
      rotationIntensity={float ? 0.12 : 0}
      floatIntensity={float ? 1 : 0}
      floatingRange={[-0.08, 0.08]}
    >
      <group ref={turn}>
        <group ref={group} scale={RING_SCALE}>
          <group ref={bandGroup}>
            <mesh geometry={setting.metal} material={metal} />
            <mesh geometry={setting.head} material={headMetal} />
            <Accents kind="round" matrices={setting.round} />
            <Accents kind="marquise" matrices={setting.marquise} />
          </group>

          <group ref={stoneGroup} position={[0, girdleY, 0]}>
            {subject && (
              <mesh ref={halo}>
                <ringGeometry args={[0.82, 0.98, 64]} />
                <meshBasicMaterial
                  transparent
                  opacity={0}
                  side={THREE.DoubleSide}
                  depthWrite={false}
                  color="#7f9fd6"
                />
              </mesh>
            )}
            {diamond ? (
              <mesh geometry={stone.geometry} material={diamond} />
            ) : (
              <mesh geometry={stone.geometry}>
                {/* carbonado: black through, polished to show that it doesn't shine */}
                <meshPhysicalMaterial
                  color={ring.stone.tint}
                  roughness={0.07}
                  metalness={0}
                  clearcoat={1}
                  clearcoatRoughness={0.05}
                  envMap={jewelEnv.map}
                  envMapIntensity={0.5}
                />
              </mesh>
            )}
          </group>
        </group>
      </group>
    </Float>
  );
}
