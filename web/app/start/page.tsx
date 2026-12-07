import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { GitHubLink } from "@/components/GitHubLink";
import { KnightBackdrop } from "@/components/knight/KnightBackdrop";
import { Spotlight } from "@/components/Spotlight";
import { WalletInput } from "@/components/WalletInput";

export const metadata: Metadata = {
  title: "Check a wallet · Aspis",
  description: "Paste any Solana wallet to see its Phoenix positions. Nothing to connect, nothing to sign.",
};

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

export default function StartPage() {
  return (
    <main className="knight relative isolate flex min-h-svh w-full flex-col items-center justify-center overflow-hidden bg-night px-4 py-10 font-ui text-petal">
      <KnightBackdrop variant="blurred" />

      {/* desktop: the check panel on the left, a live position from Phoenix on the right */}
      <div className="flex w-full flex-col items-center lg:max-w-[1120px] lg:flex-row lg:items-center lg:justify-center lg:gap-16">
        <div className="flex w-full max-w-[480px] flex-col items-center lg:shrink-0">
          <div className="w-full max-w-[480px] rounded-[20px] border border-line bg-surface/90 p-6 shadow-[0_24px_80px_rgb(0_0_0/0.4)] backdrop-blur-md sm:p-8">
            <h1 className="font-display text-[44px] italic leading-none text-petal">Check a wallet</h1>
            <p className="mt-3 text-[15px] leading-relaxed text-muted">
              Paste any Solana wallet to see its Phoenix positions. Nothing to connect, nothing to sign.
            </p>
            <div className="mt-6">
              <WalletInput examplesClassName="lg:hidden" />
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2 text-petal/80">
            <Link href="/" className="inline-flex h-11 items-center text-[14px] transition hover:text-petal">
              Back to home
            </Link>
            <span aria-hidden="true" className="text-petal/40">·</span>
            <GitHubLink className="-ml-2.5" />
          </div>
        </div>

        <div className="hidden w-full lg:block lg:max-w-[520px]">
          <Spotlight />
        </div>
      </div>
    </main>
  );
}
