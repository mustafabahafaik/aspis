import type { Metadata, Viewport } from "next";
import { LedgerView } from "@/components/LedgerView";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Alert ledger · Aspis",
  description: "Every alert Aspis raised, and what the market did 15 minutes and 1 hour later.",
};

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

export default function LedgerPage() {
  return (
    <main className="mx-auto w-full max-w-[560px] flex-1 px-5 pb-14 font-ui text-petal">
      <SiteHeader />
      <h1 className="mt-2 font-display text-[44px] italic leading-none text-petal">Alert ledger</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">
        Every alert Aspis raised, and what happened next: the price 15 minutes and 1 hour later, how close it came
        to liquidation, and whether the position was liquidated.
      </p>
      <LedgerView />
      <footer className="mt-10 border-t border-line pt-5 text-[12px] leading-relaxed text-muted">
        Outcomes are computed automatically from Phoenix 1-minute candles. Nothing is edited by hand.
      </footer>
    </main>
  );
}
