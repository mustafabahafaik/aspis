import Link from "next/link";
import { StartPill } from "./StartButton";

export const TELEGRAM_BOT_URL = "https://t.me/aspis_guard_bot";
export const GITHUB_URL = "https://github.com/mustafabahafaik/aspis";

const LINKS = [
  { href: "/live", label: "Watch room", external: false },
  { href: "/ledger", label: "Ledger", external: false },
  { href: TELEGRAM_BOT_URL, label: "Telegram bot", external: true },
  { href: GITHUB_URL, label: "GitHub", external: true },
];

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

export function TopBar() {
  return (
    <header className="absolute inset-x-0 top-0 z-20 flex items-center justify-between px-5 py-4 md:px-10 md:py-7">
      <Link href="/" className="font-brush text-[34px] leading-none text-petal [text-shadow:0_0_2px_rgb(23_22_26/0.35),0_1px_16px_rgb(23_22_26/0.6)] md:text-[44px]" aria-label="Aspis home">
        Aspis
      </Link>

      <nav aria-label="Main" className="flex items-center gap-2 md:gap-8">
        <ul className="hidden items-center gap-8 text-[14px] text-petal/90 md:flex">
          {LINKS.map((l) => (
            <li key={l.label}>
              <Link href={l.href} {...(l.external ? ext : {})} className="transition hover:text-petal">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>

        <details className="group relative md:hidden">
          <summary className="inline-flex h-9 cursor-pointer list-none items-center rounded-full px-3 text-[14px] text-petal/90 [&::-webkit-details-marker]:hidden">
            Menu
          </summary>
          <ul className="absolute right-0 mt-2 flex w-44 flex-col rounded-2xl border border-steel/30 bg-dusk/95 p-1.5 text-[15px] shadow-xl backdrop-blur">
            {LINKS.map((l) => (
              <li key={l.label}>
                <Link
                  href={l.href}
                  {...(l.external ? ext : {})}
                  className="block rounded-xl px-3 py-2.5 text-petal transition hover:bg-night/60"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </details>

        <StartPill href="/start" />
      </nav>
    </header>
  );
}
