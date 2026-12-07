import type { Light } from "@/types/aspis";

export const VERDICT: Record<Light, { word: string; text: string; border: string }> = {
  red: { word: "Danger", text: "text-rose", border: "border-rose" },
  amber: { word: "Watch", text: "text-amber", border: "border-line" },
  green: { word: "Safe", text: "text-moss", border: "border-line" },
};

/**
 * The status shape that always travels with the status word, so status is never colour alone:
 * Danger is a triangle, Watch a diamond, Safe a circle.
 */
export function StatusShape({ light, size = 12, className = "" }: { light: Light; size?: number; className?: string }) {
  const color = light === "red" ? "var(--rose)" : light === "amber" ? "var(--amber)" : "var(--moss)";
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" className={`inline-block shrink-0 ${className}`}>
      {light === "red" ? (
        <path d="M6 1.2 11.2 10.6H0.8Z" fill={color} />
      ) : light === "amber" ? (
        <path d="M6 0.8 11.2 6 6 11.2 0.8 6Z" fill={color} />
      ) : (
        <circle cx="6" cy="6" r="5" fill={color} />
      )}
    </svg>
  );
}

/** Small status word with its shape, e.g. for ledger rows. */
export function StatusTag({ light }: { light: Light }) {
  const v = VERDICT[light];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-semibold ${v.text}`}>
      <StatusShape light={light} size={10} />
      {v.word}
    </span>
  );
}
