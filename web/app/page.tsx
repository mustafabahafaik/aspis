import type { Viewport } from "next";
import { Flowers } from "@/components/knight/Flowers";
import { KnightBackdrop } from "@/components/knight/KnightBackdrop";
import { StartButton } from "@/components/knight/StartButton";
import { TopBar } from "@/components/knight/TopBar";
import { GitHubLink } from "@/components/GitHubLink";
import { UsageLine } from "@/components/UsageLine";
import { heroImage } from "@/lib/hero";

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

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
        <div className="mt-8 pl-2">
          <StartButton href="/start" />
        </div>
        {/* a plain link: /live-position redirects to the current spotlight position, so nothing to prefetch */}
        <a
          href="/live-position"
          className="ml-2 mt-2 inline-flex h-11 items-center gap-1 text-[14px] text-petal/80 underline decoration-petal/30 underline-offset-4 transition hover:text-petal hover:decoration-petal"
        >
          See a live position →
        </a>
      </section>

      <footer className="absolute inset-x-0 bottom-0 z-10 flex flex-col gap-1 px-5 pb-3 md:flex-row md:items-end md:justify-between md:gap-4 md:px-10 md:pb-5">
        <div className="space-y-0.5 text-[12px] text-petal/70">
          <p>Read-only. Aspis never holds your funds or keys.</p>
          <UsageLine className="text-[12px] text-petal/70" />
        </div>
        <div className="flex shrink-0 items-center gap-1 text-petal/60">
          {hero && <p className="text-[11px]">Photo: Anna Saveleva / Unsplash</p>}
          <GitHubLink className="-my-3.5 -mr-3.5" />
        </div>
      </footer>
    </main>
  );
}
