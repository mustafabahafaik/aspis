import type { Metadata } from "next";
import { Suspense } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { WalletView } from "@/components/WalletView";
import { PositionsSkeleton, WalletBarSkeleton } from "@/components/PositionsSkeleton";

export const metadata: Metadata = {
  title: "Positions · Aspis",
};

export default function WalletPage() {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 pb-12">
      <SiteHeader />
      {/* useParams reads the URL, so the view streams in behind a prerendered skeleton. */}
      <Suspense
        fallback={
          <div className="space-y-4">
            <WalletBarSkeleton />
            <PositionsSkeleton />
          </div>
        }
      >
        <WalletView />
      </Suspense>
    </main>
  );
}
