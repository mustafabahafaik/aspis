import Link from "next/link";
import { Logo } from "./Logo";

export function SiteHeader() {
  return (
    <header className="flex items-center justify-between py-4">
      <Logo />
      <nav className="flex items-center gap-1 text-sm">
        <Link
          href="/ledger"
          className="rounded-lg px-3 py-1.5 text-slate-400 transition hover:bg-slate-900 hover:text-slate-200"
        >
          Alert ledger
        </Link>
      </nav>
    </header>
  );
}
