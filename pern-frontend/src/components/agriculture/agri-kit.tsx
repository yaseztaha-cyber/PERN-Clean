/* Page-scoped composition pieces for the Agriculture workspace.
 *
 * Only what the shared kit does not provide: a disclosure row (the reference
 * uses it everywhere for evidence detail), a projected field outline, and a
 * metric strip. Everything here is presentational; data always comes from the
 * page that renders it.
 */
import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../ui/ds';

/** Reference-style disclosure: one ruled row, the detail opens underneath. */
export function Disclosure({
  title,
  aside,
  children,
  defaultOpen = false,
  className,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={cn('border-b border-line', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-4 py-3 text-start text-base text-ink transition-colors hover:text-accent-text"
      >
        <span className="min-w-0">{title}</span>
        <span className="flex shrink-0 items-center gap-3 text-sm text-ink-3">
          {aside}
          <ChevronDown size={14} className={cn('transition-transform duration-200', open && 'rotate-180')} />
        </span>
      </button>
      <div id={id} hidden={!open} className="pb-4 text-sm text-ink-2">
        {children}
      </div>
    </div>
  );
}

/** A hairline-separated strip of labelled numbers. */
export function Metrics({ items, className }: { items: ([ReactNode, ReactNode] | null | false)[]; className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-4', className)}>
      {items.filter((x): x is [ReactNode, ReactNode] => !!x).map(([k, v], i) => (
        <div key={i} className="min-w-0 bg-surface p-3">
          <div className="text-[10px] uppercase tracking-wider text-ink-3">{k}</div>
          <div className="num mt-1 text-lg leading-tight text-ink">{v}</div>
        </div>
      ))}
    </div>
  );
}

/** The field's own boundary, projected and fitted. No basemap, no invented data. */
export function FieldOutline({ coords, size = 320, className }: { coords: [number, number][] | null; size?: number; className?: string }) {
  const poly = coords && coords.length >= 3 ? coords : null;
  if (!poly) {
    return (
      <svg width={size} height={size} viewBox="0 0 100 100" className={className} aria-hidden="true">
        <rect x="16" y="16" width="68" height="68" rx="2" fill="none" stroke="var(--ds-line-2)" strokeWidth="0.7" strokeDasharray="4 3" />
      </svg>
    );
  }
  const k = Math.cos((poly[0][0] * Math.PI) / 180);
  const xs = poly.map((p) => p[1] * k);
  const ys = poly.map((p) => -p[0]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const s = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) || 1;
  const w = (Math.max(...xs) - x0) / s;
  const h = (Math.max(...ys) - y0) / s;
  const points = xs
    .map((x, i) => `${(((x - x0) / s) + (1 - w) / 2) * 100},${(((ys[i] - y0) / s) + (1 - h) / 2) * 100}`)
    .join(' ');
  const big = size > 100;
  return (
    <svg width={size} height={size} viewBox="-6 -6 112 112" className={className} role="img" aria-label="Field boundary">
      <polygon
        points={points}
        fill="var(--ds-wash)"
        stroke="var(--ds-accent-text)"
        strokeWidth={big ? 1.2 : 4}
        strokeDasharray={big ? '3 2' : '10 6'}
        strokeLinejoin="round"
      />
    </svg>
  );
}
