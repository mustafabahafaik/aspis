import Image from "next/image";
import Link from "next/link";
import { heroImage } from "@/lib/hero";
import { AgentsOnline } from "./live/AgentsOnline";

/**
 * Header for the inner pages: the brush wordmark (home) and quiet links. With `agents`, the Watch
 * room link becomes the live "Agents online" indicator (wallet page, Position view).
 * From tablet width up, a very faint, heavily blurred knight sits behind it (continuity with the
 * landing), fading into the pastel black within 300 px.
 */
export function SiteHeader({ agents = false }: { agents?: boolean }) {
  const hero = heroImage();
  return (
    <>
      {hero && (
        // No positioned ancestor: this spans the page's full width at the very top.
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[300px] overflow-hidden opacity-[0.06] [mask-image:linear-gradient(to_bottom,#000_20%,transparent)] max-md:hidden"
        >
          <div className="absolute -inset-20 scale-x-[-1] [filter:blur(28px)_saturate(0.6)]">
            <Image src={hero.src} alt="" fill sizes="100vw" className="object-cover object-[50%_35%]" />
          </div>
        </div>
      )}
      <header className="flex items-center justify-between py-4 sm:py-6">
        <Link href="/" className="font-brush text-[34px] leading-none text-petal" aria-label="Aspis home">
          Aspis
        </Link>
        <nav aria-label="Main" className="flex items-center text-[14px] max-[380px]:text-[13px]">
          <Link href="/start" className="inline-flex h-11 items-center px-3 text-muted transition hover:text-petal max-[380px]:px-2">
            Check a wallet
          </Link>
          {agents ? (
            <AgentsOnline className="max-[380px]:px-2" />
          ) : (
            <Link href="/live" className="inline-flex h-11 items-center px-3 text-muted transition hover:text-petal">
              Watch room
            </Link>
          )}
          <Link href="/ledger" className="-mr-3 inline-flex h-11 items-center px-3 text-muted transition hover:text-petal">
            Ledger
          </Link>
        </nav>
      </header>
    </>
  );
}
