import type { ReactNode } from "react";

/**
 * The landing's parallelogram button, for every page: the box is skewed -12° and the label is
 * skewed back so it stays upright. 44 px tall by default (the minimum hit target).
 */
const BASE =
  "relative inline-flex -skew-x-12 items-center justify-center gap-2 whitespace-nowrap rounded-[3px] transition-[translate,background-color,border-color,color] duration-200 ease-out hover:translate-x-[2px] active:translate-x-0 disabled:translate-x-0 disabled:cursor-not-allowed";

const VARIANT = {
  gold: "bg-filigree font-extrabold text-night hover:bg-[#ecd7a6] active:bg-[#d9bf82] disabled:bg-raised disabled:shadow-none disabled:text-muted",
  outline: "border border-filigree/70 font-bold text-filigree hover:bg-filigree/10 disabled:border-line disabled:text-muted",
} as const;

const SIZE = {
  md: "h-11 px-6 text-[15px]",
  lg: "h-14 px-6 text-[17px]",
  /** The card's reduce buttons: half the row each on phones, sized to the label from sm up. */
  card: "h-11 w-full px-3 text-[15px] sm:w-auto sm:px-7",
} as const;

export function slant(variant: keyof typeof VARIANT = "gold", size: keyof typeof SIZE = "md", extra = "") {
  return `${BASE} ${VARIANT[variant]} ${SIZE[size]} ${extra}`;
}

/** The upright label inside a slanted button. */
export function SlantLabel({ children }: { children: ReactNode }) {
  return <span className="inline-flex skew-x-12 items-center gap-2">{children}</span>;
}
