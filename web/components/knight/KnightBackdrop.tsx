import Image from "next/image";
import type { CSSProperties } from "react";
import { heroImage } from "@/lib/hero";

/**
 * The knight photo with its VHS pastel grade, in CSS/SVG only (the image file is untouched).
 * "hero": full grade for the landing. "blurred": heavily blurred and darkened, for the Start page.
 * Without public/hero/knight.jpg it falls back to a dark blue-to-moss gradient.
 */
export function KnightBackdrop({ variant }: { variant: "hero" | "blurred" }) {
  const hero = heroImage();

  if (variant === "blurred") {
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        {hero ? (
          <div className="absolute -inset-16 scale-x-[-1] [filter:blur(26px)_brightness(0.5)_saturate(0.55)]">
            <Image src={hero.src} alt="" fill sizes="50vw" className="object-cover" />
          </div>
        ) : (
          <div className="hero-placeholder absolute inset-0" />
        )}
        <div className="vhs-lift absolute inset-0" />
        <div className="vhs-tint absolute inset-0" />
        <div className="absolute inset-0 bg-night/45" />
        <div className="vhs-grain absolute inset-0" />
      </div>
    );
  }

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-night">
      {hero ? (
        <>
          <VhsBleedFilter />
          {/* An 80vw-wide frame, anchored left, full height; the photo covers it and fades into the
              pastel-black ground over its last part. The lilac grade lives inside the frame, so the
              dark ground keeps no blue cast. */}
          <div className="hero-photo" style={{ "--hero-aspect": hero.aspect } as CSSProperties}>
            <div className="hero-photo-img">
              <div className="hero-photo-grade">
                <Image src={hero.src} alt="" fill preload sizes="(max-width: 767px) 100vw, 80vw" className="object-cover" />
              </div>
            </div>
            <div className="vhs-lift absolute inset-0" />
            <div className="vhs-tint absolute inset-0" />
            <div className="vhs-haze absolute inset-0" />
          </div>
        </>
      ) : (
        <div className="hero-placeholder absolute inset-0" />
      )}
      {/* Readability: a light scrim under the text column on desktop, a bottom gradient on mobile,
          and soft top and bottom edges. All in the pastel-black ground color. */}
      <div className="hero-text-scrim absolute inset-0 max-md:hidden" />
      <div className="absolute inset-0 md:hidden bg-[linear-gradient(to_top,rgb(23_22_26/0.92)_12%,rgb(23_22_26/0.78)_45%,transparent_75%)]" />
      <div className="absolute inset-x-0 top-0 h-32 bg-[linear-gradient(to_bottom,rgb(23_22_26/0.5),transparent)]" />
      <div className="absolute inset-x-0 bottom-0 h-28 bg-[linear-gradient(to_top,rgb(23_22_26/0.6),transparent)]" />
      {/* Moonlight, top-left. */}
      <div className="moon-bloom absolute inset-0" />
      <div className="moon-beams absolute inset-0" />
      <div className="moon-glow absolute inset-0" />
    </div>
  );
}

/** ~2.5 px red/blue channel offset: the color bleed of a paused VHS frame. */
function VhsBleedFilter() {
  return (
    <svg width="0" height="0" className="absolute">
      <filter id="vhs-bleed" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feColorMatrix in="SourceGraphic" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
        <feOffset in="r" dx="2.5" result="r2" />
        <feColorMatrix in="SourceGraphic" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
        <feColorMatrix in="SourceGraphic" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
        <feOffset in="b" dx="-2.5" result="b2" />
        <feBlend in="r2" in2="g" mode="screen" result="rg" />
        <feBlend in="rg" in2="b2" mode="screen" />
      </filter>
    </svg>
  );
}
