import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { GitHubLink } from "@/components/GitHubLink";
import { SiteHeader } from "@/components/SiteHeader";
import { PAGE_NARROW } from "@/lib/layout";
import { WalletView } from "@/components/WalletView";
import { PositionsSkeleton, WalletBarSkeleton } from "@/components/PositionsSkeleton";

export const metadata: Metadata = {
  title: "Positions · Aspis",
};

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

export default function WalletPage() {
  return (
    <main className={`${PAGE_NARROW} flex-1 pb-14 font-ui text-petal`}>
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
      <footer className="mt-10 flex flex-col items-center text-center text-[12px] leading-relaxed text-muted">
        <p>Information, not financial advice. Aspis is read-only and never holds your funds or keys.</p>
        <GitHubLink className="-mb-3 mt-1" />
      </footer>
    </main>
  );
}
