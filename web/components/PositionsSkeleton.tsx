function Block({ className = "" }: { className?: string }) {
  return <div className={`rounded-md bg-raised ${className}`} />;
}

function CardSkeleton() {
  return (
    <div className="rounded-[14px] border border-line bg-surface p-5">
      <Block className="h-8 w-64 max-w-full" />
      <Block className="mt-2 h-4 w-44" />
      <div className="mt-6 flex h-[52px] items-end gap-[2px]">
        {[30, 42, 60, 48, 70, 88, 64, 52, 40, 46, 34, 26, 30, 22, 18, 14].map((h, i) => (
          <div key={i} className="flex-1 rounded-t-[2px] bg-raised" style={{ height: `${h}%` }} />
        ))}
      </div>
      <Block className="mt-3 h-4 w-full" />
      <div className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4">
        <Block className="h-9" />
        <Block className="h-9" />
        <Block className="h-9" />
      </div>
      <Block className="mt-5 h-11 w-40" />
    </div>
  );
}

export function PositionsSkeleton() {
  return (
    <div className="animate-pulse space-y-5" role="status" aria-label="Loading positions">
      <CardSkeleton />
      <CardSkeleton />
    </div>
  );
}

export function WalletBarSkeleton() {
  return (
    <div className="animate-pulse">
      <Block className="h-5 w-28" />
      <Block className="mt-3 h-9 w-72 max-w-full" />
      <Block className="mt-2 h-4 w-48" />
    </div>
  );
}
