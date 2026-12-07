import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { GitHubLink } from "@/components/GitHubLink";
import { SiteHeader } from "@/components/SiteHeader";
import { PAGE } from "@/lib/layout";
import { PositionView, Skeleton } from "@/components/position/PositionView";

export const metadata: Metadata = {
  title: "Position · Aspis",
};

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

export default function PositionPage() {
  return (
    <main className={`${PAGE} flex-1 pb-14 font-ui text-petal`}>
      <SiteHeader agents />
      {/* The view reads the URL (and ?demo=1), so it streams in behind a prerendered skeleton. */}
      <Suspense fallback={<Skeleton />}>
        <PositionView />
      </Suspense>
      <footer className="mt-10 flex flex-col items-center text-center text-[12px] leading-relaxed text-muted">
        <p>Information, not financial advice. Aspis is read-only and never holds your funds or keys.</p>
        <GitHubLink className="-mb-3 mt-1" />
      </footer>
    </main>
  );
}
