import Link from "next/link";
import { Logo } from "@/components/Logo";
import { UsageLine } from "@/components/UsageLine";
import { WalletInput } from "@/components/WalletInput";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5">
      <div className="flex flex-1 flex-col justify-center py-14">
        <Logo size="lg" />
        <h1 className="mt-6 text-[28px] font-semibold leading-tight tracking-tight text-slate-50">
          How thick is the shield between you and liquidation?
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-slate-400">
          Paste any wallet to see each open Phoenix perp position&apos;s real risk in plain
          dollars: how much selling it takes to reach your liquidation price, what it costs to
          close now, and what funding costs per day.
        </p>
        <div className="mt-8">
          <WalletInput />
        </div>
      </div>
      <footer className="space-y-2 border-t border-slate-800/80 py-5 text-xs text-slate-500">
        <div className="flex items-center justify-between gap-3">
          <span>Read-only by default. Aspis never holds your funds or keys.</span>
          <Link href="/ledger" className="shrink-0 hover:text-slate-300">
            Alert ledger
          </Link>
        </div>
        <UsageLine />
      </footer>
    </main>
  );
}
