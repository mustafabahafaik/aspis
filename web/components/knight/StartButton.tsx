import Link from "next/link";

/**
 * The landing's Start: a bold gold parallelogram (skewed -12°; the label is skewed back so it
 * stays upright). A thin running Greek key along the bottom edge is the only ornament.
 */
export function StartButton({ href }: { href: string }) {
  return (
    <Link
      href={href}
      aria-label="Start: check a wallet"
      className="relative inline-flex h-16 -skew-x-12 items-center overflow-hidden rounded-[3px] bg-filigree px-14 shadow-[0_10px_28px_rgb(0_0_0/0.4)] transition-[translate,background-color] duration-200 ease-out hover:translate-x-[3px] hover:bg-[#ecd7a6] active:translate-x-0 active:bg-[#d9bf82]"
    >
      {/* Running key, upright and a bit wider than the button so the slanted edges crop it cleanly. */}
      <svg aria-hidden focusable="false" className="absolute inset-x-[-12px] bottom-[7px] h-[8px] w-[calc(100%+24px)] skew-x-12">
        <defs>
          <pattern id="start-key" width="10" height="8" patternUnits="userSpaceOnUse">
            <path d="M0 7.25H10M1.5 7.25V1H8V5.25H4.25V3.25H6" fill="none" stroke="#b89b5e" strokeWidth={1.5} strokeLinecap="square" />
          </pattern>
        </defs>
        <rect width="100%" height="8" fill="url(#start-key)" />
      </svg>
      <span className="relative -mt-1 skew-x-12 font-ui text-[22px] font-extrabold leading-none text-night">Start</span>
    </Link>
  );
}

/** The small nav version: same parallelogram, outlined. */
export function StartPill({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="inline-flex h-9 -skew-x-12 items-center rounded-[2px] border border-petal/70 px-5 transition-[translate,background-color] duration-200 hover:translate-x-[2px] hover:bg-petal/10"
    >
      <span className="skew-x-12 font-ui text-[14px] font-semibold text-petal">Start</span>
    </Link>
  );
}
