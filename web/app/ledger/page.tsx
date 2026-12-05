import type { Metadata } from "next";
import { LedgerView } from "@/components/LedgerView";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Alert ledger · Aspis",
  description: "Every alert Aspis raised, and what the market did 15 minutes and 1 hour later.",
};

export default function LedgerPage() {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 pb-12">
      <SiteHeader />
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-50">Alert ledger</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-slate-400">
        Every alert Aspis raised, and what happened next: the price 15 minutes and 1 hour later, how close it came
        to liquidation, and whether the position was liquidated.
      </p>
      <LedgerView />
      <footer className="mt-10 border-t border-slate-800/80 pt-5 text-xs leading-relaxed text-slate-500">
        Outcomes are computed automatically from Phoenix 1-minute candles. Nothing is edited by hand.
      </footer>
    </main>
  );
}
