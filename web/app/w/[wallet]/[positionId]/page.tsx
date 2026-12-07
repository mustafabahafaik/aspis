import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { PositionView, Skeleton } from "@/components/position/PositionView";

export const metadata: Metadata = {
  title: "Position · Aspis",
};

export const viewport: Viewport = { themeColor: "#17161a", colorScheme: "dark" };

export default function PositionPage() {
  return (
    <main className="mx-auto w-full max-w-[1320px] flex-1 px-5 pb-14 font-ui text-petal md:px-8">
      <SiteHeader agents />
      {/* The view reads the URL (and ?demo=1), so it streams in behind a prerendered skeleton. */}
      <Suspense fallback={<Skeleton />}>
        <PositionView />
      </Suspense>
      <footer className="mt-10 text-center text-[12px] leading-relaxed text-muted">
        Information, not financial advice. Aspis is read-only and never holds your funds or keys.
      </footer>
    </main>
  );
}
