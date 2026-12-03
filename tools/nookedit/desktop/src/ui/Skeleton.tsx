type SkeletonProps = {
  width?: string | number;
  height?: string | number;
  className?: string;
};

export function Skeleton({ width, height = 12, className }: SkeletonProps) {
  return (
    <span
      className={['ui-skeleton', className].filter(Boolean).join(' ')}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

type LoadingStateProps = {
  label: string;
  compact?: boolean;
};

export function LoadingState({ label, compact = false }: LoadingStateProps) {
  return (
    <div
      className={['ui-loading', compact ? 'is-compact' : 'is-fill']
        .filter(Boolean)
        .join(' ')}
      role="status"
    >
      <span className="ui-sr-only">{label}</span>
      <div className="ui-loading-lines" aria-hidden="true">
        <Skeleton width="42%" height={14} />
        <Skeleton width="86%" />
        <Skeleton width="72%" />
        <Skeleton width="58%" />
      </div>
    </div>
  );
}

export function AppLoading({ label }: { label: string }) {
  return (
    <main className="app-loading">
      <LoadingState label={label} />
    </main>
  );
}
