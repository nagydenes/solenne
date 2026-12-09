import { Float, MeshTransmissionMaterial } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";

import type { Ring } from "@/data/rings";
import { stage } from "@/lib/stage";

const GOLD = "#C9A24B";

type Props = {
  ring: Ring;
  /** the ring the camera is currently addressing */
  focused: boolean;
  /** allow the expensive transmission material (never more than one at a time) */
  hiQuality: boolean;
  float?: boolean;
  /** this ring is the subject of a room route (extraction applies) */
  subject?: boolean;
};

/**
 * Procedural ring. Geometry is primitive-only and parameterised so a scanned
 * GLTF can replace the internals later without touching experience code.
 */
export function RingModel({ ring, focused, hiQuality, float = true, subject = false }: Props) {
  const group = useRef<THREE.Group>(null!);
  const stoneGroup = useRef<THREE.Group>(null!);
  const bandGroup = useRef<THREE.Group>(null!);
  const gold = useRef<THREE.MeshStandardMaterial>(null!);
  const cheap = useRef<THREE.MeshPhysicalMaterial>(null!);
  const halo = useRef<THREE.Mesh>(null!);

  const tint = useMemo(() => new THREE.Color(ring.stone.tint), [ring.stone.tint]);
  const tintAlt = useMemo(
    () => new THREE.Color(ring.stone.tintAlt ?? ring.stone.tint),
    [ring.stone.tintAlt, ring.stone.tint],
  );
  const live = useMemo(() => new THREE.Color(ring.stone.tint), [ring.stone.tint]);

  const prongs = useMemo(
    () =>
      [0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return [Math.cos(a) * 0.2, 0.94, Math.sin(a) * 0.2] as [number, number, number];
      }),
    [],
  );

  useFrame((state, dt) => {
    const g = group.current;
    if (!g) return;
    const d = Math.min(dt, 0.05);

    // continuous, unhurried rotation — jewelry never sits still
    const spin = subject && stage.examine ? 0 : 0.1;
    g.rotation.y += spin * d;

    // pointer sway / tilt on the focused ring only
    const target = focused ? stage.smooth.y * 0.14 : 0;
    g.rotation.x = THREE.MathUtils.lerp(g.rotation.x, target, 0.06);
    g.rotation.z = THREE.MathUtils.lerp(g.rotation.z, focused ? stage.smooth.x * 0.06 : 0, 0.06);

    // chameleon: the only stone whose daylight will not hold still
    if (ring.stone.tintAlt) {
      const t = (Math.sin((state.clock.elapsedTime / 40) * Math.PI * 2) + 1) / 2;
      live.copy(tint).lerp(tintAlt, t);
      if (cheap.current) cheap.current.color.copy(live);
    }

    // one long glint as the camera closes
    if (gold.current) {
      gold.current.envMapIntensity = THREE.MathUtils.lerp(
        gold.current.envMapIntensity,
        1.3 + (focused ? stage.glint * 0.5 : 0),
        0.08,
      );
    }

    // extraction
    if (subject) {
      const e = stage.extract;
      stoneGroup.current.position.y = e * 1.1;
      stoneGroup.current.rotation.y = e * (Math.PI / 2);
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

  const stoneColor = ring.stone.tintAlt ? ring.stone.tint : ring.stone.tint;

  return (
    <Float
      speed={0.6}
      rotationIntensity={float ? 0.12 : 0}
      floatIntensity={float ? 1 : 0}
      floatingRange={[-0.08, 0.08]}
    >
      <group ref={group} scale={0.62}>
        <group ref={bandGroup}>
          <mesh castShadow>
            <torusGeometry args={[0.9, 0.09, 16, 64]} />
            <meshStandardMaterial
              ref={gold}
              color={GOLD}
              metalness={1}
              roughness={0.12}
              envMapIntensity={1.3}
            />
          </mesh>
          {/* collet */}
          <mesh position={[0, 0.9, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.26, 0.055, 20, 48]} />
            <meshStandardMaterial color={GOLD} metalness={1} roughness={0.14} envMapIntensity={1.3} />
          </mesh>
          {prongs.map((p, i) => (
            <mesh key={i} position={p} rotation={[0, 0, 0]}>
              <coneGeometry args={[0.035, 0.28, 10]} />
              <meshStandardMaterial
                color={GOLD}
                metalness={1}
                roughness={0.16}
                envMapIntensity={1.3}
              />
            </mesh>
          ))}
        </group>

        <group ref={stoneGroup} position={[0, 1.12, 0]}>
          {subject && (
            <mesh ref={halo} rotation={[0, 0, 0]}>
              <ringGeometry args={[0.62, 0.78, 64]} />
              <meshBasicMaterial
                transparent
                opacity={0}
                side={THREE.DoubleSide}
                depthWrite={false}
                color="#7f9fd6"
              />
            </mesh>
          )}
          {ring.stone.dark ? (
            <mesh castShadow>
              <sphereGeometry args={[0.5, 32, 24, 0, Math.PI * 2, 0, Math.PI / 1.7]} />
              <meshPhysicalMaterial
                color={ring.stone.tint}
                roughness={0.08}
                metalness={0.15}
                clearcoat={1}
                clearcoatRoughness={0.1}
              />
            </mesh>
          ) : (
            <group>
              <mesh position={[0, 0.11, 0]} castShadow>
                <cylinderGeometry args={[0.32, 0.55, 0.22, 8, 1, false]} />
                {hiQuality ? (
                  <MeshTransmissionMaterial
                    resolution={128}
                    // each sample is another full render of the scene into the
                    // transmission buffer; at roughness 0.02 the extra blur
                    // passes are invisible, so one is all this stone needs
                    samples={1}
                    ior={2.42}
                    roughness={0.02}
                    thickness={0.7}
                    chromaticAberration={ring.stone.chromaticAberration}
                    color={stoneColor}
                    anisotropy={0.2}
                    distortion={0.1}
                    flatShading
                  />
                ) : (
                  <meshPhysicalMaterial
                    ref={cheap}
                    color={stoneColor}
                    metalness={0}
                    roughness={0.05}
                    ior={2.4}
                    clearcoat={1}
                    clearcoatRoughness={0.05}
                    envMapIntensity={2.2}
                    flatShading
                  />
                )}
              </mesh>
              <mesh position={[0, -0.31, 0]} rotation={[Math.PI, 0, 0]} castShadow>
                <coneGeometry args={[0.55, 0.62, 8, 1, false]} />
                {hiQuality ? (
                  <MeshTransmissionMaterial
                    resolution={128}
                    // each sample is another full render of the scene into the
                    // transmission buffer; at roughness 0.02 the extra blur
                    // passes are invisible, so one is all this stone needs
                    samples={1}
                    ior={2.42}
                    roughness={0.02}
                    thickness={0.7}
                    chromaticAberration={ring.stone.chromaticAberration}
                    color={stoneColor}
                    anisotropy={0.2}
                    distortion={0.1}
                    flatShading
                  />
                ) : (
                  <meshPhysicalMaterial
                    color={stoneColor}
                    metalness={0}
                    roughness={0.05}
                    ior={2.4}
                    clearcoat={1}
                    clearcoatRoughness={0.05}
                    envMapIntensity={2.2}
                    flatShading
                  />
                )}
              </mesh>
            </group>
          )}

        </group>
      </group>
    </Float>
  );
}
