import Link from "next/link";
import { ShieldIcon } from "./icons";

export function Logo() {
  return (
    <Link
      href="/"
      className="inline-flex items-center gap-2 text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60 rounded-lg"
      aria-label="Aspis home"
    >
      <span className="grid h-8 w-8 place-items-center rounded-xl bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/25">
        <ShieldIcon size={17} strokeWidth={2.2} />
      </span>
      <span className="text-lg font-semibold tracking-tight">Aspis</span>
    </Link>
  );
}
