import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { KnightBackdrop } from "@/components/knight/KnightBackdrop";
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

      <div className="w-full max-w-[480px] rounded-[24px] border border-steel/40 bg-dusk/85 p-6 shadow-[0_24px_80px_rgb(0_0_0/0.35)] backdrop-blur-md sm:p-8">
        <h1 className="font-display text-[44px] leading-none text-petal">Check a wallet</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-petal/85">
          Paste any Solana wallet to see its Phoenix positions. Nothing to connect, nothing to sign.
        </p>
        <div className="mt-6">
          <WalletInput />
        </div>
      </div>

      <Link href="/" className="mt-6 text-[14px] text-petal/75 transition hover:text-petal">
        Back to home
      </Link>
    </main>
  );
}
