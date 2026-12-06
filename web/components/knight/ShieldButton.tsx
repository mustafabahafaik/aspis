import Link from "next/link";

/**
 * The Start button as a round hoplite shield (an aspis): a gold rim engraved with a running
 * Greek key, a thin inner ring, and a convex dark bronze face lit from the top-left, like the
 * moonlight. On hover/focus the rim brightens and the key ring turns 12°.
 */

const C = 66; // viewBox center (132 × 132)
const KEY_UNITS = 30;
const UNIT = 7; // grid columns per key unit
const R_OUT = 61.6; // key motif, outer edge (v = 0)
const R_IN = 52.4; // key motif, inner baseline (v = 8)

// One key hook in grid units (u along the band, v from the outer edge in to the baseline).
const HOOK: [number, number][] = [
  [0, 8],
  [0, 1],
  [5, 1],
  [5, 6],
  [2, 6],
  [2, 3.5],
  [3.5, 3.5],
];

function polar(u: number, v: number): [number, number] {
  const theta = ((u / (KEY_UNITS * UNIT)) * 360 - 90) * (Math.PI / 180);
  const r = R_OUT - (v / 8) * (R_OUT - R_IN);
  return [C + r * Math.cos(theta), C + r * Math.sin(theta)];
}

/** The key pattern bent around the ring; segments along the band are subdivided so they follow the arc. */
function meanderPath(): string {
  const parts: string[] = [];
  for (let k = 0; k < KEY_UNITS; k++) {
    const pts: [number, number][] = [];
    for (let i = 0; i < HOOK.length; i++) {
      const [u, v] = HOOK[i];
      if (i === 0) {
        pts.push(polar(k * UNIT + u, v));
        continue;
      }
      const [pu, pv] = HOOK[i - 1];
      const steps = Math.max(1, Math.ceil(Math.abs(u - pu) * 2));
      for (let s = 1; s <= steps; s++) pts.push(polar(k * UNIT + pu + ((u - pu) * s) / steps, pv + ((v - pv) * s) / steps));
    }
    parts.push(pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join(""));
  }
  return parts.join("");
}

const MEANDER = meanderPath();

export function ShieldButton({ href }: { href: string }) {
  return (
    <Link
      href={href}
      aria-label="Start: check a wallet"
      className="shield group relative inline-grid size-[112px] place-items-center rounded-full shadow-[0_14px_34px_rgb(0_0_0/0.5),0_2px_6px_rgb(0_0_0/0.35)] transition-transform duration-150 active:scale-[0.97] md:size-[132px]"
    >
      {/* Rim: gold band with a bevel, lit from the top-left. */}
      <svg viewBox="0 0 132 132" className="shield-rim absolute inset-0 size-full" aria-hidden focusable="false">
        <defs>
          <linearGradient id="shield-rim" x1="0.15" y1="0.1" x2="0.85" y2="0.95">
            <stop offset="0" stopColor="#efdcab" />
            <stop offset="0.4" stopColor="#d9bf83" />
            <stop offset="1" stopColor="#8c6e3c" />
          </linearGradient>
        </defs>
        <circle cx={C} cy={C} r={56.8} fill="none" stroke="url(#shield-rim)" strokeWidth={14.6} />
        <circle cx={C} cy={C} r={64.2} fill="none" stroke="#4b3a22" strokeWidth={1.2} />
        <circle cx={C} cy={C} r={62.9} fill="none" stroke="#f6e8c2" strokeOpacity={0.55} strokeWidth={0.6} />
        <circle cx={C} cy={C} r={51.2} fill="none" stroke="#6f5833" strokeWidth={0.8} />
      </svg>

      {/* Engraved running key: dark groove, light lower-right edge. Turns on hover/focus. */}
      <svg viewBox="0 0 132 132" className="shield-key absolute inset-0 size-full" aria-hidden focusable="false">
        <path d={MEANDER} fill="none" stroke="#fff3d0" strokeOpacity={0.55} strokeWidth={0.7} transform="translate(0.45 0.45)" strokeLinejoin="miter" />
        <path d={MEANDER} fill="none" stroke="#7a6034" strokeWidth={1.05} strokeLinejoin="miter" />
      </svg>

      {/* The domed bronze bowl: it bulges toward the viewer, so it casts a soft shadow onto the
          lower-right of the rim, catches the moon as a crescent at the top-left, and picks up a
          little reflected light along its lower edge. A thin gold ring sits where it meets the rim. */}
      <svg viewBox="0 0 132 132" className="absolute inset-0 size-full" aria-hidden focusable="false">
        <defs>
          <radialGradient id="shield-face" cx="0.38" cy="0.33" r="0.75">
            <stop offset="0" stopColor="#94704a" />
            <stop offset="0.4" stopColor="#5e442b" />
            <stop offset="0.82" stopColor="#2f2216" />
            <stop offset="1" stopColor="#1f160e" />
          </radialGradient>
          <linearGradient id="shield-bounce" x1="0.2" y1="0.15" x2="0.85" y2="0.9">
            <stop offset="0.55" stopColor="#d7b47c" stopOpacity={0} />
            <stop offset="1" stopColor="#d7b47c" stopOpacity={0.45} />
          </linearGradient>
          <filter id="shield-soft" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="1.8" />
          </filter>
          <filter id="shield-softer" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.6" />
          </filter>
        </defs>
        <circle cx={C + 2.4} cy={C + 2.8} r={48.6} fill="#120c06" fillOpacity={0.55} filter="url(#shield-soft)" />
        <circle cx={C} cy={C} r={48.4} fill="none" stroke="#e2c98f" strokeWidth={0.9} />
        <circle cx={C} cy={C} r={47.6} fill="url(#shield-face)" />
        <circle cx={C} cy={C} r={46.4} fill="none" stroke="url(#shield-bounce)" strokeWidth={1.6} />
        <path
          d="M30 62 C30 42 44 30 62 28 C50 33 40 44 38 60 Z"
          fill="#eef2ff"
          fillOpacity={0.42}
          filter="url(#shield-softer)"
        />
      </svg>

      <span className="relative font-display text-[26px] italic leading-none text-petal [text-shadow:0_1px_3px_rgb(0_0_0/0.6)] md:text-[30px]">
        Start
      </span>
    </Link>
  );
}
