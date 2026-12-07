import type { CSSProperties } from "react";

/**
 * A wireframe round hoplite shield (an aspis): rim, a Greek key band, rings, radial struts and the
 * boss. Used two ways:
 *  - drawing: `progress` 0..1 draws the parts outside-in with stroke-dashoffset (the agent console,
 *    one more part per finished pipeline step);
 *  - idle: fully drawn, the key band turning slowly, with pulse rings sent out by the Watch room.
 * Reduced motion: no drawing transition, no rotation, no pulses (see globals.css).
 */

const R = { rim: 96, rim2: 88, bandOut: 80, bandIn: 68, ring: 52, mid: 36, boss: 22, core: 10 };

/** Greek key hooks around the band, as one path. */
function meanderPath(units = 28): string {
  const pts: [number, number][] = [
    [0.1, 0],
    [0.1, 0.8],
    [0.8, 0.8],
    [0.8, 0.25],
    [0.35, 0.25],
    [0.35, 0.55],
    [0.6, 0.55],
  ];
  const d = (Math.PI * 2) / units;
  const xy = (k: number, u: number, v: number) => {
    const a = (k + u) * d - Math.PI / 2;
    const r = R.bandIn + 2 + v * (R.bandOut - R.bandIn - 4);
    return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
  };
  let out = "";
  for (let k = 0; k < units; k++) out += pts.map(([u, v], i) => `${i ? "L" : "M"}${xy(k, u, v)}`).join("") + " ";
  return out.trim();
}

function strutsPath(n = 12): string {
  let out = "";
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    out += `M${(R.boss * Math.cos(a)).toFixed(2)} ${(R.boss * Math.sin(a)).toFixed(2)}L${(R.ring * Math.cos(a)).toFixed(2)} ${(R.ring * Math.sin(a)).toFixed(2)}`;
  }
  return out;
}

const MEANDER = meanderPath();
const STRUTS = strutsPath();

/** Drawing order, outside-in. */
type Part = { kind: "circle"; r: number } | { kind: "path"; d: string; key?: boolean };
const PARTS: Part[] = [
  { kind: "circle", r: R.rim },
  { kind: "circle", r: R.rim2 },
  { kind: "circle", r: R.bandOut },
  { kind: "path", d: MEANDER, key: true },
  { kind: "circle", r: R.bandIn },
  { kind: "circle", r: R.ring },
  { kind: "path", d: STRUTS },
  { kind: "circle", r: R.mid },
  { kind: "circle", r: R.boss },
  { kind: "circle", r: R.core },
];
export const SHIELD_PARTS = PARTS.length;

export interface ShieldPulse {
  id: string;
  color: string;
  strong?: boolean;
}

export function AspisShield({
  progress,
  flash = false,
  error = false,
  idle = false,
  pulses = [],
  className = "",
  title,
}: {
  /** 0..1 drawn; undefined = fully drawn. */
  progress?: number;
  /** Flash gold once (when the pipeline finishes). */
  flash?: boolean;
  error?: boolean;
  /** Turn the Greek key band slowly (Watch room). */
  idle?: boolean;
  pulses?: ShieldPulse[];
  className?: string;
  title?: string;
}) {
  const drawn = progress ?? 1;
  const stroke = error ? "var(--rose)" : "var(--filigree)";
  return (
    <svg
      viewBox="-120 -120 240 240"
      className={`overflow-visible ${flash ? "shield-flash" : ""} ${className}`}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {/* pulses behind the shield */}
      {pulses.map((p) => (
        <circle
          key={p.id}
          r={R.rim}
          fill="none"
          stroke={p.color}
          strokeWidth={p.strong ? 3 : 1.5}
          className={p.strong ? "shield-pulse shield-pulse-strong" : "shield-pulse"}
        />
      ))}

      {/* ghost: the whole wireframe, faint */}
      <g fill="none" stroke="var(--line)" strokeWidth={1}>
        {PARTS.map((part, i) =>
          part.kind === "circle" ? <circle key={i} r={part.r} /> : <path key={i} d={part.d} />,
        )}
      </g>

      {/* drawn strokes */}
      <g fill="none" stroke={stroke} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" className="shield-strokes">
        {PARTS.map((part, i) => {
          const p = Math.max(0, Math.min(1, drawn * PARTS.length - i));
          const style: CSSProperties = { strokeDasharray: 1, strokeDashoffset: 1 - p };
          if (part.kind === "circle") {
            // start drawing at 12 o'clock
            return <circle key={i} r={part.r} pathLength={1} transform="rotate(-90)" className="shield-part" style={style} />;
          }
          const el = <path key={i} d={part.d} pathLength={1} className="shield-part" style={style} />;
          return part.key && idle ? (
            <g key={i} className="shield-key-spin">
              {el}
            </g>
          ) : (
            el
          );
        })}
      </g>
    </svg>
  );
}
