import { Quaternion } from "three";

import { rings } from "@/data/rings";

export type CursorLabel = "" | "VIEW" | "OPEN" | "DRAG";

/** the header's COLLECTION link, clicked on the home page: walk to it */
export const COLLECTION_EVENT = "solenne:collection";

/**
 * Mutable, non-reactive experience store. GSAP and the pointer listener write
 * here; useFrame reads and lerps. Never triggers React renders.
 */
export const stage = {
  /** scrubbed 0..6 — 0 = arrival, 1..5 = ring stations, 6 = collection */
  path: 0,
  focus: 0.22,
  /** depth-of-field focus in world units (view depth of the addressed ring) */
  focusWorld: 10,
  station: 0,
  mode: "home" as "home" | "room",
  slug: null as string | null,
  examine: false,
  view: "BOTH" as "RING" | "DIAMOND" | "BOTH",
  light: 0.72,
  /** 0..1 stone separation in the room route */
  extract: 0,
  /** the room the visitor just left: the walk resumes at its station */
  returnTo: null as string | null,
  /** examine: how the visitor has turned the ring in their hand (world axes) */
  turn: new Quaternion(),
  /** examine: height above the ring's origin it turns about, world units */
  pivot: 0.8,
  /** examine: the camera's distance to the pivot — the focus pull follows it */
  examineFocus: 0,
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

// Framed for the marquise solitaires: the look target sits between the shank
// and the stone, and the eye is a little above the crown, as at a vitrine.
// A portrait phone sees only ~18° across, and a navette turned side-on is
// longer than the ring is wide — so on mobile the eye stands further back and
// aims low, keeping the whole stone in the upper half, clear of the label.
const mobileDock = (i: number): Keyframe => {
  const p = rings[i]!.position;
  return { pos: [p[0], p[1] + 0.3, p[2] + 4.7], look: [p[0], p[1] - 0.2, p[2]], focus: 0.06 };
};

const desktopDock = (i: number): Keyframe => {
  const p = rings[i]!.position;
  return {
    pos: [p[0] - 0.66, p[1] + 0.5, p[2] + 2.45],
    look: [p[0] + 0.1, p[1] + 0.24, p[2]],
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
    pos: [p[0], p[1] + 0.12, p[2] + (mobile ? 4.3 : 2.1)], // the risen navette turns side-on: a phone needs the distance
    look: [p[0], p[1] + 0.26, p[2]],
    focus: 0.038,
  };
}
