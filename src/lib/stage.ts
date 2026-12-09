import { rings } from "@/data/rings";

export type CursorLabel = "" | "VIEW" | "OPEN" | "DRAG";

/**
 * Mutable, non-reactive experience store. GSAP and the pointer listener write
 * here; useFrame reads and lerps. Never triggers React renders.
 */
export const stage = {
  /** scrubbed 0..6 — 0 = arrival, 1..5 = ring stations, 6 = collection */
  path: 0,
  focus: 0.22,
  station: 0,
  mode: "home" as "home" | "room",
  slug: null as string | null,
  examine: false,
  view: "BOTH" as "RING" | "DIAMOND" | "BOTH",
  light: 0.72,
  /** 0..1 stone separation in the room route */
  extract: 0,
  halo: 0,
  /** other rings dim out in a room */
  soloed: 0,
  glint: 0,
  ready: false,
  pointer: { x: 0, y: 0 },
  smooth: { x: 0, y: 0 },
  /** screen-space position of the focused ring, written by the scene */
  hotspot: { x: -1, y: -1, r: 0, visible: false },
  cursorLabel: "" as CursorLabel,
  reduced: false,
  mobile: false,
};

export type Keyframe = {
  pos: [number, number, number];
  look: [number, number, number];
  focus: number;
};

const mobileDock = (i: number): Keyframe => {
  const p = rings[i]!.position;
  return { pos: [p[0], p[1] + 0.1, p[2] + 2.9], look: [p[0], p[1], p[2]], focus: 0.06 };
};

const desktopDock = (i: number): Keyframe => {
  const p = rings[i]!.position;
  return {
    pos: [p[0] - 0.62, p[1] + 0.18, p[2] + 2.2],
    look: [p[0] + 0.1, p[1], p[2]],
    focus: 0.05,
  };
};

export function keyframes(mobile: boolean): Keyframe[] {
  const dock = mobile ? mobileDock : desktopDock;
  return [
    { pos: [0, 0.4, 9], look: [-1.4, 0.3, -2], focus: 0.24 },
    dock(0),
    dock(1),
    dock(2),
    dock(3),
    dock(4),
    { pos: [0, 2.9, 3.4], look: [0, 0.1, -12], focus: 0.32 },
  ];
}

export function roomKeyframe(i: number, mobile: boolean): Keyframe {
  const p = rings[i]!.position;
  return {
    pos: [p[0], p[1] - 0.12, p[2] + (mobile ? 2.3 : 1.6)],
    look: [p[0], p[1] + 0.1, p[2]],
    focus: 0.038,
  };
}
