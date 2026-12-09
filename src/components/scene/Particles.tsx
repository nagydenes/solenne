import { useFrame } from "@react-three/fiber";
import { memo, useMemo, useRef } from "react";
import * as THREE from "three";

import { rings } from "@/data/rings";
import { stage } from "@/lib/stage";

/** Drifting motes — the room's air. Colour crossfades with the station. */
export const Particles = memo(function Particles({ count }: { count: number }) {
  const points = useRef<THREE.Points>(null!);
  const mat = useRef<THREE.PointsMaterial>(null!);
  const target = useMemo(() => new THREE.Color("#C7D2E4"), []);

  const { positions, drift } = useMemo(() => {
    const positions = new Float32Array(count * 3);
    const drift = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 14;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 7;
      positions[i * 3 + 2] = -Math.random() * 28 + 3;
      drift[i * 3] = (Math.random() - 0.5) * 0.02;
      drift[i * 3 + 1] = (Math.random() - 0.5) * 0.03;
      drift[i * 3 + 2] = (Math.random() - 0.5) * 0.01;
    }
    return { positions, drift };
  }, [count]);

  useFrame((_, dt) => {
    const geo = points.current.geometry;
    const arr = geo.attributes['position']!.array as Float32Array;
    const d = Math.min(dt, 0.05);
    const idx = Math.min(4, Math.max(0, Math.round(stage.path) - 1));
    const station = rings[idx]!;
    // direction of the air changes room to room
    const sign = idx === 0 ? -1 : idx === 1 ? 1 : idx === 2 ? 0.15 : idx === 3 ? 0.4 : 0.2;
    for (let i = 0; i < count; i++) {
      arr[i * 3] = arr[i * 3]! + drift[i * 3]! * d * 60 * (idx === 4 ? 1.4 : 0.4);
      arr[i * 3 + 1] = arr[i * 3 + 1]! + sign * d * 0.06 + drift[i * 3 + 1]! * d * 10;
      if (arr[i * 3 + 1]! > 3.6) arr[i * 3 + 1] = -3.6;
      if (arr[i * 3 + 1]! < -3.6) arr[i * 3 + 1] = 3.6;
    }
    geo.attributes['position']!.needsUpdate = true;

    target.set(station.atmosphere.particles);
    mat.current.color.lerp(target, 0.02);
    mat.current.opacity = THREE.MathUtils.lerp(
      mat.current.opacity,
      stage.mode === "room" ? 0.08 : 0.5,
      0.03,
    );
  });

  return (
    <points ref={points}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        ref={mat}
        size={0.014}
        transparent
        opacity={0.5}
        depthWrite={false}
        sizeAttenuation
      />
    </points>
  );
});
