import type { Ring } from "@/data/rings";
import { specLine } from "@/data/rings";

export function RarityGauge({ value }: { value: number }) {
  return (
    <div className="mt-3 flex items-center gap-3">
      <span className="mono" style={{ color: "var(--fog)" }}>
        RARITY INDEX {value.toFixed(1)} / 100
      </span>
      <span className="relative block h-px w-[120px]" style={{ background: "var(--glass)" }}>
        <span
          className="absolute -top-[3px] block h-[6px] w-px"
          style={{ background: "var(--beryl)", left: `${value}%` }}
        />
      </span>
    </div>
  );
}

/** The museum label. Name / subtitle / origin line / rarity gauge. */
export function MuseumLabel({ ring, huge = true }: { ring: Ring; huge?: boolean }) {
  return (
    <div>
      <h2
        className="display leading-[0.95]"
        style={{
          color: "var(--ink)",
          // the floor lets "L'INCONSTANTE" fit a 375px phone; above ~390px 9vw rules
        fontSize: huge ? "clamp(2.2rem, 9vw, 9rem)" : "clamp(1.6rem, 3vw, 2.6rem)",
        }}
      >
        {ring.name}
      </h2>
      <p
        className="editorial mt-3 italic"
        style={{ color: "var(--ink)", fontSize: "clamp(1.05rem,1.6vw,1.5rem)" }}
      >
        {ring.subtitle}
      </p>
      <p className="mono mt-6" style={{ color: "var(--fog)" }}>
        {specLine(ring)}
      </p>
      <RarityGauge value={ring.rarity} />
    </div>
  );
}
