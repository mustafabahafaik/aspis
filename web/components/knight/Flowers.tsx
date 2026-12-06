import type { CSSProperties } from "react";

/**
 * Small white five-petal flowers growing out of the grass along the bottom of the hero,
 * plus a sparse patch in the lower-right grass. Laid out from a fixed seed so server and
 * client render the same thing. Each one sways around its stem base (see .flower in globals.css).
 */

interface Flower {
  x: number; // % from left (stem base)
  y: number; // % from bottom (stem base)
  head: number; // flower diameter, px
  stem: number; // px
  lean: number; // px the head sits left/right of the base
  spin: number; // deg, petal rotation
  blur: number; // px, nearest flowers only
  alpha: number;
  dur: number; // s
  delay: number; // s
  amp: number; // deg
  mobile: boolean;
}

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

type Tier = "far" | "mid" | "near";
const TIERS: Record<Tier, { head: [number, number]; stem: [number, number]; y: [number, number]; blur: number; alpha: number }> = {
  far: { head: [7, 10], stem: [8, 18], y: [5, 12], blur: 0.4, alpha: 0.62 },
  mid: { head: [11, 15], stem: [14, 30], y: [1, 6], blur: 0, alpha: 0.9 },
  near: { head: [18, 22], stem: [30, 54], y: [-4, 0], blur: 1.2, alpha: 1 },
};

const MOBILE_COUNT = 15;

function layout(): Flower[] {
  const r = rng(20261206);
  const between = (a: number, b: number) => a + r() * (b - a);
  const out: Flower[] = [];
  let mobile = 0;
  const add = (tier: Tier, x: number, onMobile: boolean, y?: number) => {
    const t = TIERS[tier];
    const showOnMobile = onMobile && mobile < MOBILE_COUNT;
    if (showOnMobile) mobile++;
    out.push({
      x,
      y: y ?? between(t.y[0], t.y[1]),
      head: Math.round(between(t.head[0], t.head[1])),
      stem: Math.round(between(t.stem[0], t.stem[1])),
      lean: between(-5, 5),
      spin: between(0, 72),
      blur: t.blur,
      alpha: t.alpha,
      dur: +between(3, 7).toFixed(2),
      delay: -+between(0, 7).toFixed(2),
      amp: +between(2, 6).toFixed(2),
      mobile: showOnMobile,
    });
  };

  // Tight clumps along the bottom band with gaps between them, like flowers in a meadow.
  const clumps: [center: number, count: number][] = [
    [3, 5], [11, 3], [19, 4], [30, 3], [39, 4], [50, 2], [60, 3], [72, 3], [83, 3], [93, 2],
  ];
  for (const [center, count] of clumps) {
    for (let i = 0; i < count; i++) {
      const roll = r();
      const tier: Tier = roll < 0.16 ? "near" : roll < 0.5 ? "mid" : "far";
      add(tier, center + between(-2.5, 2.5), i % 2 === 0);
    }
  }
  // Sparse patch in the lower-right grass: distant, small, soft. Desktop only.
  for (let i = 0; i < 8; i++) add("far", between(71, 97), false, between(12, 24));
  return out;
}

const FLOWERS = layout();

function FlowerSvg({ f }: { f: Flower }) {
  const pad = 7;
  const w = f.head + pad * 2;
  const h = f.stem + f.head;
  const base = w / 2;
  const hx = base + f.lean;
  const hy = f.head / 2;
  const petal = { rx: f.head * 0.17, ry: f.head * 0.25, cy: -f.head * 0.24 };
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden
      focusable="false"
      style={f.blur ? { filter: `blur(${f.blur}px)` } : undefined}
    >
      <path
        d={`M${base} ${h} Q${base + f.lean * 0.15} ${h - f.stem * 0.55} ${hx} ${hy + f.head * 0.2}`}
        fill="none"
        stroke={`rgb(143 179 154 / ${f.head < 11 ? 0.28 : 0.5})`}
        strokeWidth={f.head > 16 ? 1.5 : 1}
        strokeLinecap="round"
      />
      {f.head >= 11 && (
        <ellipse
          cx={base + f.lean * 0.1 + (f.lean > 0 ? -3 : 3)}
          cy={h - f.stem * 0.35}
          rx={f.head * 0.12}
          ry={f.head * 0.3}
          transform={`rotate(${f.lean > 0 ? -35 : 35} ${base + f.lean * 0.1} ${h - f.stem * 0.35})`}
          fill="rgb(143 179 154 / 0.45)"
        />
      )}
      <g transform={`translate(${hx} ${hy}) rotate(${f.spin})`} fill="#f3efe6">
        {[0, 72, 144, 216, 288].map((a) => (
          <ellipse key={a} cx={0} cy={petal.cy} rx={petal.rx} ry={petal.ry} transform={`rotate(${a})`} />
        ))}
        <circle r={f.head * 0.1} fill="#e2c98f" />
      </g>
    </svg>
  );
}

export function Flowers() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {FLOWERS.map((f, i) => {
        const style = {
          left: `${f.x}%`,
          bottom: `${f.y}%`,
          marginLeft: -(f.head / 2 + 7),
          opacity: f.alpha,
          "--dur": `${f.dur}s`,
          "--delay": `${f.delay}s`,
          "--amp": `${f.amp}deg`,
        } as CSSProperties;
        return (
          <div key={i} className={`flower ${f.mobile ? "" : "max-md:hidden"}`} style={style}>
            <FlowerSvg f={f} />
          </div>
        );
      })}
    </div>
  );
}
