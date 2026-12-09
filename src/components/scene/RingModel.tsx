import { Float } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import type { Ring } from "@/data/rings";
import { stage } from "@/lib/stage";
import { createDiamondMaterial } from "./DiamondMaterial";
import { BAND_INNER, settingGeometry, stoneGeometry, type Cut } from "./marquise";

const GOLD = "#C9A24B";
/** the whole ring's scale in the gallery */
const RING_SCALE = 0.62;
/** world height of the seated stone above a ring's origin — focus / orbit target */
export const STONE_LIFT = 0.8;
/** the crown leans toward the visitor, so the cut reads from eye level */
const TILT = 0.3;
/** a 2:1 marquise for a 4 ct stone, in ring units */
const BASE = { length: 1.36, width: 0.68 };
const BAND_TOP = BAND_INNER + 0.14;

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

/**
 * A marquise solitaire: the stone is a traced, faceted convex hull; the gold is
 * one merged mesh. Geometry is cached per cut and size, so the five rings
 * build in a few milliseconds and share everything they can.
 */
export function RingModel({ ring, focused, hiQuality, float = true, subject = false, index = 0 }: Props) {
  const scene = useThree((s) => s.scene);
  const group = useRef<THREE.Group>(null!);
  const stoneGroup = useRef<THREE.Group>(null!);
  const bandGroup = useRef<THREE.Group>(null!);
  const gold = useRef<THREE.MeshStandardMaterial>(null!);
  const halo = useRef<THREE.Mesh>(null!);

  const cut: Cut = ring.stone.cut ?? (ring.stone.dark ? "cabochon" : "brilliant");
  const size = caratScale(ring.carat);

  const { stone, setting, girdleY } = useMemo(() => {
    const dims = { length: BASE.length * size, width: BASE.width * size };
    const stone = stoneGeometry(cut, dims);
    // seat the culet just clear of the shank; a cabochon sits higher, on show
    const girdleY = BAND_TOP + (cut === "cabochon" ? 0.17 : 0.07) - stone.bottom;
    const setting = settingGeometry({
      dims,
      girdleY,
      girdle: 0.028 * (dims.width / 2),
      stoneBottom: stone.bottom,
    });
    return { stone, setting, girdleY };
  }, [cut, size]);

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
    const target = TILT + (focused ? stage.smooth.y * 0.14 : 0);
    g.rotation.x = THREE.MathUtils.lerp(g.rotation.x, target, 0.06);
    g.rotation.z = THREE.MathUtils.lerp(g.rotation.z, focused ? stage.smooth.x * 0.06 : 0, 0.06);

    if (diamond) {
      diamond.uniforms.envMap.value = scene.environment;
      // chameleon: the only stone whose daylight will not hold still
      if (ring.stone.tintAlt) {
        const t = (Math.sin((state.clock.elapsedTime / 40) * Math.PI * 2) + 1) / 2;
        diamond.uniforms.tint.value.copy(tint).lerp(tintAlt, t);
      }
    }

    // one long glint as the camera closes
    if (gold.current) {
      gold.current.envMapIntensity = THREE.MathUtils.lerp(
        gold.current.envMapIntensity,
        1.3 + (focused ? stage.glint * 0.5 : 0),
        0.08,
      );
    }

    // extraction: the stone rises out of its prongs, turns its length across
    // the view and lifts its crown to the visitor, so the navette reads whole
    if (subject) {
      const e = stage.extract;
      stoneGroup.current.position.y = girdleY + e * 1.1;
      stoneGroup.current.rotation.y = e * (Math.PI / 2);
      stoneGroup.current.rotation.x = e * 0.85;
      if (halo.current) {
        const m = halo.current.material as THREE.Material;
        m.opacity = stage.halo * 0.2;
        halo.current.scale.setScalar(1 + stage.halo * 0.5);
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
      <group ref={group} scale={RING_SCALE}>
        <group ref={bandGroup}>
          <mesh geometry={setting}>
            <meshStandardMaterial
              ref={gold}
              color={GOLD}
              metalness={1}
              roughness={0.13}
              envMapIntensity={1.3}
            />
          </mesh>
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
                envMapIntensity={0.5}
              />
            </mesh>
          )}
        </group>
      </group>
    </Float>
  );
}
