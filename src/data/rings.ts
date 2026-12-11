import type { Cut } from "@/components/scene/marquise";
import type { Design, Metal } from "@/components/scene/settings";

export type Ring = {
  slug: string;
  numeral: string;
  name: string;
  subtitle: string;
  origin: string;
  carat: string;
  type: string;
  color?: string;
  clarity: string;
  cut: string;
  rarity: number;
  stone: {
    tint: string;
    tintAlt?: string;
    chromaticAberration: number;
    dark?: boolean;
    /** how the marquise is faceted (defaults: brilliant, or cabochon if dark) */
    cut?: Cut;
    /** body-colour density: how strongly light is tinted on its way through */
    absorb?: number;
  };
  /** the metalwork around the stone */
  setting: {
    design: Design;
    metal: Metal;
    /** one line for the ring's page */
    line: string;
  };
  atmosphere: {
    room: string;
    roomAlt?: string;
    particles: string;
    accent: string;
    particleCount: number;
    shadow: number;
  };
  position: [number, number, number];
  mythology: string;
  story: string;
};

export const rings: Ring[] = [
  {
    slug: "vesperine",
    numeral: "I",
    name: "VESPÉRINE",
    subtitle: "The Diamond of the Evening Star",
    origin: "GOLCONDA",
    carat: "4.12 CT",
    type: "TYPE IIA",
    color: "D",
    clarity: "IF",
    cut: "ANTIQUE MARQUISE",
    rarity: 97.1,
    stone: { tint: "#F4F2EC", chromaticAberration: 0.08, cut: "antique", absorb: 0.25 },
    setting: {
      design: "engraved",
      metal: "yellow",
      line: "YELLOW GOLD · MILGRAIN EDGES · SIX CLAWS · MADE FOR ONE STONE",
    },
    atmosphere: {
      room: "#E9EDF3",
      particles: "#C7D2E4",
      accent: "#9FB4D8",
      particleCount: 140,
      shadow: 0.28,
    },
    position: [-1.4, 0.3, -2],
    mythology:
      "Found the year the old mine closed, in gravel that had been worked three times over. The sorters had passed it twice. It did not wish to be found by daylight.",
    story:
      "Golconda is spoken of in the past tense — a source exhausted, a purity no longer pulled from the earth. Vespérine is among the last of that water: so empty of nitrogen that instruments read it as absence. The cutter kept it for two years and refused every symmetry chart, faceting by lamplight, as such stones were first judged. It does not sparkle so much as admit light — the way a window admits evening.",
  },
  {
    slug: "amaranthe",
    numeral: "II",
    name: "AMARANTHE",
    subtitle: "The Diamond of the Last Bloom",
    origin: "ARGYLE",
    carat: "1.87 CT",
    type: "FANCY VIVID PINK",
    clarity: "VS1",
    cut: "MARQUISE",
    rarity: 98.4,
    stone: { tint: "#F0C6CF", chromaticAberration: 0.05, cut: "brilliant", absorb: 2.4 },
    setting: { design: "leaf", metal: "rose", line: "ROSE GOLD · SIX MARQUISE LEAVES · SIX CLAWS" },
    atmosphere: {
      room: "#F4E7EA",
      particles: "#DBA7B4",
      accent: "#C98FA0",
      particleCount: 140,
      shadow: 0.28,
    },
    position: [1.4, 0.5, -7],
    mythology:
      "Cut from the final parcel of a mine that no longer exists. When the earth stopped giving pink, it gave this.",
    story:
      "No element makes a diamond pink. The colour is a wound — a distortion of the lattice under a pressure no laboratory has repeated. The mine that produced nearly every great pink closed quietly; its last parcels were sorted by hand, in silence, like letters from someone gone. Amaranthe was the palest and the largest of them. The house named it for the flower that is said not to fade, because everything else about it already had.",
  },
  {
    slug: "ondine",
    numeral: "III",
    name: "ONDINE",
    subtitle: "The Diamond of Still Water",
    origin: "CULLINAN",
    carat: "3.05 CT",
    type: "FANCY DEEP BLUE · TYPE IIB",
    clarity: "VVS2",
    cut: "MARQUISE STEP CUT",
    rarity: 98.9,
    stone: { tint: "#8FB3D9", chromaticAberration: 0.06, cut: "step", absorb: 1.6 },
    setting: {
      design: "stations",
      metal: "white",
      line: "PLATINUM · SIX MARQUISE STATIONS · SIX CLAWS",
    },
    atmosphere: {
      room: "#DEE7F0",
      particles: "#8FB3D9",
      accent: "#5D82B8",
      particleCount: 140,
      shadow: 0.28,
    },
    position: [-1.2, 0.2, -12],
    mythology:
      "Type IIb stones carry current; the sorters say they feel colder than the tray they sit in. Ondine came from below the waterline of the old workings.",
    story:
      "A whisper of boron — one atom in a million — lets this stone conduct electricity, and lends it a blue that is not a colour so much as a depth. Step-cut against all advice, because the house wanted stillness rather than fire: long, quiet facets like water with the wind gone. Held to the ear it gives nothing back, and yet everyone who wears it says the same word. Cold. They say it the way one says it about the sea, meaning: alive.",
  },
  {
    slug: "nocturne",
    numeral: "IV",
    name: "NOCTURNE",
    subtitle: "The Diamond That Fell",
    origin: "BAHIA",
    carat: "5.53 CT",
    type: "CARBONADO",
    clarity: "OPAQUE",
    cut: "MARQUISE, UNFACETED DOME",
    rarity: 96.8,
    stone: { tint: "#15151A", chromaticAberration: 0.02, dark: true, cut: "cabochon" },
    setting: {
      design: "cluster",
      metal: "yellow",
      line: "YELLOW GOLD · TEN WHITE DIAMONDS · SIX CLAWS",
    },
    atmosphere: {
      room: "#BEC0BC",
      particles: "#55565A",
      accent: "#6B6B78",
      particleCount: 90,
      shadow: 0.45,
    },
    position: [1.3, 0.45, -17],
    mythology:
      "Carbonado is found where diamonds should not be, and some hold that it did not form here at all. Nocturne may be older than the ground it was pulled from.",
    story:
      "It is not cut the way diamonds are cut, because it is not made the way diamonds are made: millions of crystals grown into one another, black through and through, harder to work than anything the lapidaries had met. If the theory is right, it crossed a darkness longer than the Earth has had a name, and fell. The house does not polish it to shine. It polishes it to show that it doesn't.",
  },
  {
    slug: "linconstante",
    numeral: "V",
    name: "L'INCONSTANTE",
    subtitle: "The Diamond That Turns",
    origin: "PROVENANCE WITHHELD",
    carat: "4.44 CT",
    type: "CHAMELEON, FANCY DARK GRAY-YELLOWISH GREEN",
    clarity: "SI1",
    cut: "MARQUISE BRILLIANT",
    rarity: 99.2,
    stone: {
      tint: "#A8A874",
      tintAlt: "#8B9985",
      chromaticAberration: 0.07,
      cut: "brilliant",
      absorb: 2,
    },
    setting: {
      design: "vine",
      metal: "yellow",
      line: "TWISTED YELLOW GOLD · A VINE OF WHITE DIAMONDS · SIX CLAWS",
    },
    atmosphere: {
      room: "#EDEAD9",
      roomAlt: "#E0E5E1",
      particles: "#B7B287",
      accent: "#B0A45C",
      particleCount: 140,
      shadow: 0.28,
    },
    position: [0, 0.35, -22],
    mythology:
      "Kept in darkness, it turns. Brought to the light, it turns back. The archive stores it in an opened box, so that it is never entirely one thing.",
    story:
      "A handful of diamonds refuse a fixed colour: warmth or a few hours of dark will walk them from olive toward amber and home again, and no consensus explains why. The house acquired it without papers and has declined every offer to test it, on the grounds that some questions are worth more than their answers. It is the only stone in the collection that has never photographed the same way twice. The archivists no longer try.",
  },
];

export const bySlug = (slug: string) => rings.find((r) => r.slug === slug);

export const specLine = (r: Ring) => [r.origin, r.carat, r.type].filter(Boolean).join(" · ");

export const fullSpec = (r: Ring) =>
  [r.origin, r.carat, r.type, r.color ? `COLOUR ${r.color}` : null, r.clarity, r.cut]
    .filter(Boolean)
    .join(" · ");

export const PORCELAIN = "#F2F3F0";
