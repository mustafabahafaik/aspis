function Block({ className = "" }: { className?: string }) {
  return <div className={`rounded-md bg-slate-800/70 ${className}`} />;
}

function CardSkeleton() {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex items-start justify-between">
        <div className="space-y-2">
          <Block className="h-6 w-32" />
          <Block className="h-4 w-40" />
        </div>
        <Block className="h-6 w-20 rounded-full" />
      </div>
      <div className="mt-5 grid grid-cols-3 gap-2">
        <Block className="h-9" />
        <Block className="h-9" />
        <Block className="h-9" />
      </div>
      <Block className="mt-3 h-2 w-full rounded-full" />
      <div className="mt-5 space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
        <Block className="h-3 w-16" />
        <Block className="h-10 w-36" />
        <Block className="h-4 w-56" />
        <Block className="h-1.5 w-full rounded-full" />
        <Block className="h-1.5 w-1/3 rounded-full" />
      </div>
      <Block className="mt-5 h-11 w-full rounded-xl" />
    </div>
  );
}

export function PositionsSkeleton() {
  return (
    <div className="animate-pulse space-y-4" role="status" aria-label="Loading positions">
      <CardSkeleton />
      <CardSkeleton />
    </div>
  );
}

export function WalletBarSkeleton() {
  return (
    <div className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3">
      <Block className="h-3 w-12" />
      <Block className="mt-2 h-5 w-28" />
    </div>
  );
}
