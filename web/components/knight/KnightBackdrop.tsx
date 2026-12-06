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
          {/* What the photo's feathered edge fades into: a tiny copy blown up and blurred. */}
          <div className="hero-extension max-md:hidden">
            <Image src={hero.src} alt="" fill sizes="128px" className="object-cover object-[30%_50%]" />
          </div>
          <div className="hero-photo" style={{ "--hero-aspect": hero.aspect } as CSSProperties}>
            <div className="hero-photo-grade">
              <Image
                src={hero.src}
                alt=""
                fill
                preload
                sizes={`(max-width: 767px) 100vw, ${Math.ceil(hero.aspect * 100)}vh`}
                className="object-cover"
              />
            </div>
          </div>
          {/* Fade the extension into night on the far right. */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,transparent_70%,rgb(35_43_58/0.6)_100%)] max-md:hidden" />
        </>
      ) : (
        <div className="hero-placeholder absolute inset-0" />
      )}
      <div className="vhs-lift absolute inset-0" />
      <div className="vhs-tint absolute inset-0" />
      {hero && <div className="vhs-haze absolute inset-0" />}
      {/* Readability scrims: right text column on desktop, lower half on mobile, plus top and bottom edges. */}
      <div className="absolute inset-0 max-md:hidden bg-[linear-gradient(to_right,transparent_44%,rgb(35_43_58/0.3)_53%,rgb(35_43_58/0.58)_62%,rgb(35_43_58/0.74)_71%,rgb(35_43_58/0.8)_100%)]" />
      <div className="absolute inset-0 md:hidden bg-[linear-gradient(to_top,rgb(35_43_58/0.9)_12%,rgb(35_43_58/0.78)_45%,transparent_75%)]" />
      <div className="absolute inset-x-0 top-0 h-32 bg-[linear-gradient(to_bottom,rgb(35_43_58/0.6),transparent)]" />
      <div className="absolute inset-x-0 bottom-0 h-28 bg-[linear-gradient(to_top,rgb(35_43_58/0.65),transparent)]" />
      {/* Moonlight, top-left. */}
      <div className="moon-bloom absolute inset-0" />
      <div className="moon-beams absolute inset-0" />
      <div className="moon-glow absolute inset-0" />
      <div className="moon-core absolute inset-0" />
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
