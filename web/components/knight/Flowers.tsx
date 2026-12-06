import type { CSSProperties, ReactNode } from "react";

/**
 * Wildflowers growing out of the grass at the bottom of the hero: mostly chamomile (slim petals,
 * domed gold center, heads seen from the side), a few clusters of tiny white field flowers, and
 * grass blades in front of some of them. Three depths: far (small, soft), mid (sharp), near
 * (large, out of focus). A slow gust crosses the meadow left to right: every plant shares one
 * period and starts later the further right it stands; heads swing a little more than stems.
 * Each moving part is its own transformed box, so the animation stays on the compositor.
 * Clumps are placed by hand, clear of the text block and the footer captions.
 */

type Layer = "far" | "mid" | "near";

interface Daisy {
  kind: "daisy";
  layer: Layer;
  dx: number; // px from the clump anchor
  dy: number;
  r: number; // head radius, px
  stem: number;
  lean: number;
  squash: number; // 0.55–0.85: head seen from the side
  tilt: number; // deg
  petals: number;
  leaves: number;
  amp: number; // deg of sway at the stem base
}

interface Cluster {
  kind: "cluster";
  layer: Layer;
  dx: number;
  dy: number;
  stem: number;
  lean: number;
  florets: number;
  amp: number;
}

interface Grass {
  kind: "grass";
  layer: Layer;
  dx: number;
  dy: number;
  blades: { h: number; bend: number; w: number; tone: number }[];
  amp: number;
}

type Plant = Daisy | Cluster | Grass;

interface Clump {
  x: number; // % from left
  y: number; // % from bottom
  plants: Plant[];
}

const PERIOD = 7; // s, shared by every plant so the gust stays coherent
const GUST_CROSSING = 2.4; // s for the gust to cross the full width

const daisy = (layer: Layer, dx: number, dy: number, r: number, stem: number, lean: number, squash: number, tilt: number, petals: number, leaves: number, amp: number): Daisy => ({
  kind: "daisy", layer, dx, dy, r, stem, lean, squash, tilt, petals, leaves, amp,
});
const cluster = (layer: Layer, dx: number, dy: number, stem: number, lean: number, florets: number, amp: number): Cluster => ({
  kind: "cluster", layer, dx, dy, stem, lean, florets, amp,
});
const grass = (layer: Layer, dx: number, dy: number, blades: [h: number, bend: number, w: number, tone: number][], amp: number): Grass => ({
  kind: "grass", layer, dx, dy, blades: blades.map(([h, bend, w, tone]) => ({ h, bend, w, tone })), amp,
});

// Desktop: ~20 flowers in five clumps.
const DESKTOP: Clump[] = [
  {
    x: 5, y: 8.5,
    plants: [
      grass("far", -14, 0, [[34, -6, 2, 0.2], [26, 5, 1.6, 0.5]], 3),
      daisy("far", -6, 2, 6, 30, -3, 0.62, -8, 13, 1, 2.4),
      daisy("far", 10, 0, 5, 22, 4, 0.7, 10, 12, 0, 2.8),
      cluster("far", 22, 3, 26, 3, 4, 2.6),
      grass("far", 2, -2, [[22, 4, 1.6, 0.35]], 3.2),
      grass("far", 30, -1, [[26, 5, 1.5, 0.45], [18, -4, 1.3, 0.25]], 3),
    ],
  },
  {
    x: 27, y: 2,
    plants: [
      grass("mid", -40, 0, [[70, -10, 3, 0.15], [54, 8, 2.4, 0.45]], 3.4),
      daisy("mid", -22, 4, 11, 78, -6, 0.6, -12, 15, 2, 3.2),
      daisy("mid", 4, 0, 9, 58, 5, 0.78, 8, 14, 1, 3.6),
      daisy("far", 48, 14, 5, 30, 3, 0.7, 6, 12, 0, 2.8),
      cluster("mid", 26, 6, 44, 6, 5, 3.4),
      daisy("near", -30, -110, 23, 190, 10, 0.68, 14, 16, 2, 1.6),
      grass("mid", -6, -4, [[64, 7, 2.6, 0.3], [48, -5, 2, 0.6], [40, 12, 1.8, 0.4]], 3.8),
      grass("mid", 18, -3, [[52, -9, 2.2, 0.2], [38, 6, 1.8, 0.5]], 3.6),
      grass("mid", 40, -2, [[44, 8, 2, 0.35], [34, -4, 1.6, 0.6]], 3.4),
    ],
  },
  {
    x: 44, y: 3.5,
    plants: [
      daisy("mid", -12, 0, 10, 66, -4, 0.72, -6, 14, 1, 3.4),
      daisy("mid", -40, 6, 9, 52, -5, 0.8, -14, 13, 1, 3.6),
      daisy("far", 14, 10, 6, 34, 3, 0.64, 12, 13, 1, 2.8),
      cluster("mid", 30, 2, 38, -4, 4, 3.6),
      grass("mid", 2, -2, [[58, -8, 2.4, 0.25], [44, 6, 2, 0.55]], 3.6),
      grass("mid", -26, -3, [[46, -6, 2, 0.4], [36, 7, 1.7, 0.2]], 3.4),
      grass("mid", 40, -2, [[40, 7, 1.8, 0.5]], 3.8),
    ],
  },
  {
    x: 59, y: 1.5,
    plants: [
      daisy("mid", -16, 2, 11, 84, 7, 0.58, 14, 16, 2, 3.0),
      daisy("far", 18, 12, 6, 38, 4, 0.66, 10, 13, 1, 2.8),
      daisy("near", 40, -120, 26, 200, -12, 0.74, -10, 16, 2, 1.5),
      grass("mid", -2, -4, [[76, 9, 2.8, 0.2], [60, -6, 2.2, 0.5]], 3.4),
      grass("mid", -30, -3, [[54, -8, 2.2, 0.35], [40, 5, 1.8, 0.55]], 3.6),
      grass("mid", 14, -2, [[46, 6, 2, 0.3]], 3.2),
    ],
  },
  {
    x: 79, y: 13,
    plants: [
      grass("far", -30, 0, [[30, -5, 1.6, 0.3], [24, 4, 1.4, 0.5]], 3),
      daisy("far", -16, 0, 6, 32, -3, 0.6, -10, 13, 1, 2.6),
      daisy("far", 6, 6, 5, 26, 4, 0.72, 8, 12, 0, 3),
      cluster("far", 28, 2, 24, 3, 4, 2.8),
      daisy("far", 52, -4, 6, 36, 5, 0.66, 12, 14, 1, 2.4),
      cluster("far", 80, 8, 20, -2, 3, 3),
      grass("far", 40, -3, [[28, 6, 1.5, 0.4]], 3.4),
      grass("far", 66, -2, [[24, -5, 1.4, 0.3], [18, 4, 1.2, 0.5]], 3.2),
      grass("far", 92, 4, [[22, 4, 1.3, 0.4]], 3),
    ],
  },
];

// Mobile: ~10 flowers between the footer captions and the text block.
const MOBILE: Clump[] = [
  {
    x: 10, y: 8,
    plants: [
      daisy("mid", -8, 0, 8, 44, -3, 0.66, -10, 14, 1, 3.2),
      daisy("far", 14, 6, 5, 26, 3, 0.7, 8, 12, 0, 2.8),
      cluster("far", 30, 4, 24, 3, 4, 3),
      grass("mid", 0, -2, [[40, 6, 2, 0.3], [30, -5, 1.6, 0.55]], 3.6),
    ],
  },
  {
    x: 46, y: 8.5,
    plants: [
      daisy("mid", -10, 0, 9, 50, 4, 0.6, 10, 15, 1, 3.4),
      cluster("mid", 14, 2, 34, 4, 4, 3.4),
      daisy("far", 32, 8, 5, 22, -2, 0.66, -6, 12, 0, 2.8),
    ],
  },
  {
    x: 78, y: 8,
    plants: [
      daisy("far", -12, 4, 6, 28, -3, 0.62, -12, 13, 1, 2.8),
      daisy("mid", 8, 0, 8, 46, 5, 0.74, 10, 14, 1, 3.2),
      cluster("mid", 26, 4, 30, -3, 4, 3.4),
      grass("mid", 0, -2, [[42, -7, 2, 0.25], [32, 6, 1.6, 0.5]], 3.6),
    ],
  },
  {
    x: 96, y: -4,
    plants: [daisy("near", 0, 0, 20, 120, -10, 0.7, -12, 16, 2, 1.6)],
  },
];

const LAYER = {
  far: { blur: 0.7, opacity: 0.78, stroke: 0.9, z: 1, head: 1.15 },
  mid: { blur: 0, opacity: 1, stroke: 1.5, z: 2, head: 1.3 },
  near: { blur: 2.4, opacity: 0.9, stroke: 2.8, z: 3, head: 1 },
} as const;

// ---- colors, graded into the scene (never pure white) ----
const PETAL = [236, 232, 240];
const PETAL_SHADOW = [158, 155, 182];
const STEM = "#62806b";
const LEAF = "#57735f";
const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(" ")})`;
const grassTone = (t: number) => mix([62, 82, 70], [124, 146, 128], t);

function petalPath(r: number, len: number, w: number) {
  const base = r * 0.26;
  return `M0 ${-base} C${w} ${-r * 0.42} ${w * 0.85} ${-len * 0.86} 0 ${-len} C${-w * 0.85} ${-len * 0.86} ${-w} ${-r * 0.42} 0 ${-base}Z`;
}

function DaisyHead({ p, id }: { p: Daisy; id: string }) {
  const { r, squash, tilt, petals } = p;
  const size = r * 2 + 4;
  const c = size / 2;
  const items: ReactNode[] = [];
  for (let i = 0; i < petals; i++) {
    const a = (360 / petals) * i + ((i * 37) % 9) - 4;
    const len = r * (0.9 + ((i * 53) % 10) / 100);
    // Lower petals, as seen on screen, sit in a cool shadow.
    const down = (1 - Math.cos(((a + tilt) * Math.PI) / 180)) / 2;
    items.push(
      <path
        key={i}
        d={petalPath(r, len, r * (petals > 14 ? 0.13 : 0.15))}
        transform={`rotate(${a.toFixed(1)})`}
        fill={mix(PETAL, PETAL_SHADOW, Math.pow(down, 1.5))}
        stroke="rgb(70 66 92 / 0.25)"
        strokeWidth={p.layer === "far" ? 0 : 0.35}
      />,
    );
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden focusable="false">
      <defs>
        <radialGradient id={id} cx="0.5" cy="0.5" fx="0.32" fy="0.25" r="0.6">
          <stop offset="0" stopColor="#ecd99c" />
          <stop offset="0.45" stopColor="#d9c07a" />
          <stop offset="1" stopColor="#937a42" />
        </radialGradient>
      </defs>
      <g transform={`translate(${c} ${c}) rotate(${tilt}) scale(1 ${squash})`}>{items}</g>
      {/* The domed center rises above the petal disc. */}
      <g transform={`translate(${c} ${c}) rotate(${tilt})`}>
        <ellipse cx={0} cy={-r * 0.08} rx={r * 0.3} ry={r * 0.3 * squash + r * 0.07} fill={`url(#${id})`} />
      </g>
    </svg>
  );
}

function ClusterHead({ p }: { p: Cluster }) {
  const size = 30;
  const c = size / 2;
  const florets: ReactNode[] = [];
  for (let i = 0; i < p.florets; i++) {
    const t = p.florets === 1 ? 0.5 : i / (p.florets - 1);
    const fx = c + (t - 0.5) * 18 + ((i * 7) % 3) - 1;
    const fy = c + 4 - Math.sin(t * Math.PI) * 7 + ((i * 5) % 3);
    const fr = 1.5 + ((i * 3) % 3) * 0.3;
    florets.push(
      <g key={i}>
        <path d={`M${c} ${c + 12} Q${(c + fx) / 2} ${c + 8} ${fx} ${fy + fr}`} stroke={STEM} strokeWidth={0.6} fill="none" />
        {[0, 72, 144, 216, 288].map((a) => (
          <circle
            key={a}
            cx={fx + Math.sin((a * Math.PI) / 180) * fr * 0.75}
            cy={fy - Math.cos((a * Math.PI) / 180) * fr * 0.6}
            r={fr * 0.62}
            fill={mix(PETAL, PETAL_SHADOW, a > 90 && a < 270 ? 0.35 : 0.05)}
          />
        ))}
        <circle cx={fx} cy={fy} r={fr * 0.36} fill="#cdb983" />
      </g>,
    );
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden focusable="false">
      {florets}
    </svg>
  );
}

function leafPath(len: number, w: number) {
  return `M0 0 C${len * 0.3} ${-w} ${len * 0.75} ${-w * 0.9} ${len} ${-w * 0.1} C${len * 0.7} ${w * 0.35} ${len * 0.3} ${w * 0.4} 0 0Z`;
}

function StemSvg({ h, lean, width, leaves, leafLen, blur }: { h: number; lean: number; width: number; leaves: number; leafLen: number; blur: number }) {
  const w = Math.max(24, Math.abs(lean) * 2 + leafLen * 2 + 8);
  const b = w / 2;
  const leafAt = [0.32, 0.55].slice(0, leaves);
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden
      focusable="false"
      className="absolute bottom-0"
      style={{ left: -b, filter: blur ? `blur(${blur}px)` : undefined }}
    >
      <path d={`M${b} ${h} C${b} ${h * 0.6} ${b + lean * 0.2} ${h * 0.3} ${b + lean} 0`} stroke={STEM} strokeWidth={width} fill="none" strokeLinecap="round" />
      {leafAt.map((t, i) => {
        const y = h * (1 - t);
        const x = b + lean * t * t * 0.6;
        const right = i % 2 === 0;
        return (
          <path
            key={t}
            d={leafPath(leafLen, leafLen * 0.22)}
            fill={LEAF}
            transform={`translate(${x} ${y}) rotate(${right ? -38 : 218}) scale(1 ${right ? 1 : -1})`}
          />
        );
      })}
    </svg>
  );
}

function GrassSvg({ p, blur }: { p: Grass; blur: number }) {
  const h = Math.max(...p.blades.map((b) => b.h));
  const w = 40;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden
      focusable="false"
      className="absolute bottom-0"
      style={{ left: -w / 2, filter: blur ? `blur(${blur}px)` : undefined }}
    >
      {p.blades.map((bl, i) => {
        const x = w / 2 + (i - (p.blades.length - 1) / 2) * 3;
        return (
          <path
            key={i}
            d={`M${x - bl.w / 2} ${h} Q${x + bl.bend * 0.3} ${h - bl.h * 0.55} ${x + bl.bend} ${h - bl.h} Q${x + bl.bend * 0.3 + bl.w * 0.4} ${h - bl.h * 0.55} ${x + bl.w / 2} ${h}Z`}
            fill={grassTone(bl.tone)}
            opacity={0.85}
          />
        );
      })}
    </svg>
  );
}

function PlantView({ p, clumpX, id }: { p: Plant; clumpX: number; id: string }) {
  const L = LAYER[p.layer];
  const delay = (clumpX / 100) * GUST_CROSSING + p.dx / 900;
  const style = {
    left: p.dx,
    bottom: p.dy,
    opacity: L.opacity,
    zIndex: L.z,
    "--amp": `${p.amp}deg`,
    "--delay": `${delay.toFixed(2)}s`,
    "--period": `${PERIOD}s`,
  } as CSSProperties;

  if (p.kind === "grass") {
    return (
      <div className="plant" style={style}>
        <GrassSvg p={p} blur={L.blur} />
      </div>
    );
  }

  const stem = p.stem;
  const headStyle = (w: number, h: number): CSSProperties =>
    ({
      left: p.lean - w / 2,
      bottom: stem - h / 2,
      width: w,
      height: h,
      filter: L.blur ? `blur(${L.blur}px)` : undefined,
      "--amp": `${(p.amp * 0.55).toFixed(2)}deg`,
      "--delay": `${(delay + 0.18).toFixed(2)}s`,
    }) as CSSProperties;

  if (p.kind === "cluster") {
    return (
      <div className="plant" style={style}>
        <StemSvg h={stem} lean={p.lean} width={L.stroke * 0.8} leaves={1} leafLen={8} blur={L.blur} />
        <div className="plant-head" style={headStyle(30, 30)}>
          <ClusterHead p={p} />
        </div>
      </div>
    );
  }

  const head = { ...p, r: Math.round(p.r * L.head) };
  const size = head.r * 2 + 4;
  return (
    <div className="plant" style={style}>
      <StemSvg h={stem} lean={p.lean} width={L.stroke} leaves={p.leaves} leafLen={head.r * 1.4} blur={L.blur} />
      <div className="plant-head" style={headStyle(size, size)}>
        <DaisyHead p={head} id={id} />
      </div>
    </div>
  );
}

function Meadow({ clumps, prefix, className }: { clumps: Clump[]; prefix: string; className: string }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      {clumps.map((c, ci) => (
        <div key={ci} className="absolute" style={{ left: `${c.x}%`, bottom: `${c.y}%` }}>
          {c.plants.map((p, pi) => (
            <PlantView key={pi} p={p} clumpX={c.x} id={`${prefix}-dome-${ci}-${pi}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function Flowers() {
  return (
    <>
      <Meadow clumps={DESKTOP} prefix="d" className="max-md:hidden" />
      <Meadow clumps={MOBILE} prefix="m" className="md:hidden" />
    </>
  );
}
