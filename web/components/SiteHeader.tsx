import Link from "next/link";

/** Header for the inner pages: the brush wordmark (home) and quiet links. */
export function SiteHeader() {
  return (
    <header className="flex items-center justify-between py-4 sm:py-6">
      <Link href="/" className="font-brush text-[34px] leading-none text-petal" aria-label="Aspis home">
        Aspis
      </Link>
      <nav aria-label="Main" className="flex items-center text-[14px] max-[380px]:text-[13px]">
        <Link href="/start" className="inline-flex h-11 items-center px-3 text-muted transition hover:text-petal">
          Check a wallet
        </Link>
        <Link href="/live" className="inline-flex h-11 items-center px-3 text-muted transition hover:text-petal">
          Watch room
        </Link>
        <Link href="/ledger" className="-mr-3 inline-flex h-11 items-center px-3 text-muted transition hover:text-petal">
          Ledger
        </Link>
      </nav>
    </header>
  );
}
