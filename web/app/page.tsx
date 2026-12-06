import type { Viewport } from "next";
import Link from "next/link";
import { Flowers } from "@/components/knight/Flowers";
import { KnightBackdrop } from "@/components/knight/KnightBackdrop";
import { TopBar } from "@/components/knight/TopBar";
import { UsageLine } from "@/components/UsageLine";
import { heroImage } from "@/lib/hero";

export const viewport: Viewport = { themeColor: "#232b3a", colorScheme: "dark" };

export default function Home() {
  const hero = heroImage();
  return (
    <main className="knight knight-hero relative isolate h-svh min-h-[600px] w-full overflow-hidden bg-night font-ui text-petal">
      <KnightBackdrop variant="hero" />
      <Flowers />
      <div aria-hidden className="vhs-scanlines pointer-events-none absolute inset-0" />
      <div aria-hidden className="vhs-grain pointer-events-none absolute inset-0" />

      <TopBar />

      <section className="absolute inset-x-5 bottom-[18%] z-10 md:inset-x-auto md:bottom-auto md:left-[66%] md:right-[4%] md:top-1/2 md:-translate-y-1/2">
        <h1 className="font-display text-[clamp(48px,7vw,104px)] italic leading-[0.92] tracking-[-0.01em] text-petal">
          Know your shield.
        </h1>
        <p className="mt-5 max-w-[24rem] text-balance text-[17px] leading-snug text-petal/90 md:text-[18px]">
          Liquidation risk for Phoenix perps,<br className="max-md:hidden" /> in dollars.
        </p>
        <Link
          href="/start"
          className="mt-8 inline-flex h-14 w-full items-center justify-center rounded-full bg-filigree px-14 text-[17px] font-semibold text-night shadow-[0_8px_30px_rgb(0_0_0/0.25)] transition hover:bg-[#ead7a8] active:bg-[#d8bd7f] md:w-auto"
        >
          Start
        </Link>
      </section>

      <footer className="absolute inset-x-0 bottom-0 z-10 flex flex-col gap-1 px-5 pb-3 md:flex-row md:items-end md:justify-between md:gap-4 md:px-10 md:pb-5">
        <div className="space-y-0.5 text-[12px] text-petal/70">
          <p>Read-only. Aspis never holds your funds or keys.</p>
          <UsageLine className="text-[12px] text-petal/70" />
        </div>
        {hero && (
          <p className="shrink-0 text-[11px] text-petal/60">Photo: Anna Saveleva / Unsplash</p>
        )}
      </footer>
    </main>
  );
}
