import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { WatchRoom } from "@/components/live/WatchRoom";
import { GitHubLink } from "@/components/GitHubLink";
import { SiteHeader } from "@/components/SiteHeader";
import { PAGE } from "@/lib/layout";

export const metadata: Metadata = {
  title: "Watch room · Aspis",
  description: "Aspis at work, live: wallet polls, distance thresholds, liquidations on Phoenix, ledger outcomes and alerts.",
};

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

export default function LivePage() {
  return (
    <main className={`${PAGE} flex-1 pb-12 font-ui text-petal`}>
      <SiteHeader />
      {/* the room reads the clock as it renders, so it starts on the client */}
      <Suspense
        fallback={
          <div className="animate-pulse" role="status" aria-label="Loading the Watch room">
            <div className="h-12 w-64 rounded-md bg-raised" />
            <div className="mt-6 h-[540px] rounded-[14px] bg-surface" />
          </div>
        }
      >
        <WatchRoom />
      </Suspense>
      <footer className="mt-8 flex items-start justify-between gap-4 border-t border-line pt-5 text-[12px] leading-relaxed text-muted">
        <p>
          Read-only. Wallets appear shortened; Telegram alerts appear without any chat or wallet data. Information, not
          financial advice.
        </p>
        <GitHubLink className="-my-3 -mr-3" />
      </footer>
    </main>
  );
}
