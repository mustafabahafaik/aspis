import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Alert ledger · Aspis",
};

export default function LedgerPage() {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 pb-12">
      <SiteHeader />
      <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-50">Alert ledger</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-slate-300">
          Every alert Aspis sends, with what happened 15 minutes and 1 hour later. Coming soon.
        </p>
      </section>
    </main>
  );
}
