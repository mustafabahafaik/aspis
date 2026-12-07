import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { WalletView } from "@/components/WalletView";
import { PositionsSkeleton, WalletBarSkeleton } from "@/components/PositionsSkeleton";

export const metadata: Metadata = {
  title: "Positions · Aspis",
};

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

export default function WalletPage() {
  return (
    <main className="mx-auto w-full max-w-[560px] flex-1 px-5 pb-14 font-ui text-petal">
      <SiteHeader agents />
      {/* useParams reads the URL, so the view streams in behind a prerendered skeleton. */}
      <Suspense
        fallback={
          <div>
            <WalletBarSkeleton />
            <div className="mt-6">
              <PositionsSkeleton />
            </div>
          </div>
        }
      >
        <WalletView />
      </Suspense>
      <footer className="mt-10 text-center text-[12px] leading-relaxed text-muted">
        Information, not financial advice. Aspis is read-only and never holds your funds or keys.
      </footer>
    </main>
  );
}
