/* oxlint-disable react/only-export-components */
/**
 * Tidal Ink design system · shared primitives
 * -------------------------------------------
 * Ported from the approved UI reference (see docs/ui-migration/REFERENCE_INVENTORY.md).
 * These components are additive: the legacy primitives in `components/ui` keep
 * their API and behaviour. Use these for new work and page migrations.
 *
 * Conventions
 * - Styling comes from the design-system classes in src/index.css
 *   (.btn, .btn-primary, .input, .panel, .float, .tbl, ...) plus Tidal Ink
 *   Tailwind tokens (text-ink, text-ink-2, border-line, bg-deep, ...).
 * - Labels are props, never hard-coded, so pages stay translatable.
 * - Icons are lucide-react (the reference's Phosphor icons are mapped 1:1).
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronDown, Minus, Search, X } from 'lucide-react';
import clsx, { type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

/* ---------- buttons ---------- */

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant;
  size?: 'sm' | 'md';
  icon?: ReactNode;
};

export function Button({ variant = 'secondary', size = 'md', icon, className, children, ...p }: BtnProps) {
  return (
    <button type="button" className={cn('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', className)} {...p}>
      {icon}
      {children}
    </button>
  );
}

export function Tip({ label, children, side = 'bottom' }: { label: ReactNode; children: ReactNode; side?: 'bottom' | 'top' | 'right' }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef(0);
  const show = (delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const el = ref.current?.firstElementChild;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setPos(
        side === 'right'
          ? { x: r.right + 8, y: r.top + r.height / 2 }
          : { x: Math.max(70, Math.min(window.innerWidth - 70, r.left + r.width / 2)), y: side === 'bottom' ? r.bottom + 7 : r.top - 7 },
      );
    }, delay);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setPos(null);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <span
      ref={ref}
      className="contents"
      onPointerEnter={(e) => e.pointerType === 'mouse' && show(320)}
      onPointerLeave={hide}
      onFocus={(e) => (e.target as HTMLElement).matches(':focus-visible') && show(0)}
      onBlur={hide}
      onPointerDown={hide}
    >
      {children}
      {pos &&
        createPortal(
          <span
            role="tooltip"
            className="float anim-fade pointer-events-none fixed z-[1400] w-max max-w-[270px] px-2.5 py-1.5 text-xs text-ink"
            style={{
              left: pos.x,
              top: pos.y,
              transform: side === 'right' ? 'translateY(-50%)' : side === 'bottom' ? 'translateX(-50%)' : 'translate(-50%,-100%)',
            }}
          >
            {label}
          </span>,
          document.body,
        )}
    </span>
  );
}

export function IconButton({ label, side, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; side?: 'bottom' | 'top' | 'right' }) {
  return (
    <Tip label={label} side={side}>
      <button type="button" aria-label={label} className={cn('icon-btn', className)} {...p}>
        {children}
      </button>
    </Tip>
  );
}

/* ---------- form controls ---------- */

type Opt = { value: string; label: string };

export function Select({
  value,
  onChange,
  options,
  groups,
  label,
  hideLabel,
  stacked,
  className,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  options?: Opt[];
  groups?: { label: string; options: Opt[] }[];
  label: string;
  hideLabel?: boolean;
  stacked?: boolean;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <label className={cn(stacked ? 'flex flex-col gap-1.5' : 'inline-flex items-center gap-2', 'min-w-0', className)}>
      <span className={hideLabel ? 'sr-only' : 'shrink-0 text-sm text-ink-3'}>{label}</span>
      <span className="relative min-w-0 flex-1">
        <select className="input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label={hideLabel ? label : undefined}>
          {options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {groups?.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <ChevronDown size={13} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
      </span>
    </label>
  );
}

export function TextField({ label, hint, error, className, hideLabel, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string; hideLabel?: boolean }) {
  const id = useId();
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-sm text-ink-2'}>
        {label}
      </label>
      <input id={id} className={cn('input', error && 'border-alert')} aria-invalid={!!error} aria-describedby={hint || error ? `${id}-h` : undefined} {...p} />
      {(error || hint) && (
        <span id={`${id}-h`} className={cn('text-xs', error ? 'text-alert' : 'text-ink-3')}>
          {error || hint}
        </span>
      )}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder, label, className }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <Search size={15} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
      <input className="input ps-8 pe-8" type="text" role="searchbox" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange('')} className="absolute end-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-ink-3 hover:text-ink">
          <X size={13} />
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
  size = 'md',
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; title?: string }[];
  label: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (d: number) => {
    const i = options.findIndex((o) => o.value === value);
    const n = (i + d + options.length) % options.length;
    onChange(options[n].value);
    refs.current[n]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex max-w-full overflow-x-auto rounded-[7px] bg-deep p-[3px] ring-1 ring-line', className)}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            title={o.title}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault();
                move(1);
              }
              if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault();
                move(-1);
              }
            }}
            className={cn(
              'relative shrink-0 whitespace-nowrap rounded-[5px] px-2.5 text-sm transition-colors',
              size === 'sm' ? 'h-6' : 'h-7',
              on ? 'bg-raised text-ink shadow-[0_0_0_1px_var(--ds-line-2)]' : 'text-ink-3 hover:text-ink',
            )}
          >
            <span className="relative inline-flex items-center gap-1.5">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Switch({ checked, onChange, label, desc, disabled, hideLabel }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc?: ReactNode; disabled?: boolean; hideLabel?: boolean }) {
  const btn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-45', checked ? 'bg-accent' : 'bg-line-2')}
    >
      <span className={cn('absolute top-[3px] size-3.5 rounded-full transition-[inset-inline-start] duration-200', checked ? 'start-[19px] bg-accent-ink' : 'start-[3px] bg-ink')} />
    </button>
  );
  if (hideLabel) return btn;
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="min-w-0">
        <div className="text-base text-ink">{label}</div>
        {desc && <div className="mt-0.5 max-w-[60ch] text-sm text-ink-3">{desc}</div>}
      </div>
      <div className="pt-0.5">{btn}</div>
    </div>
  );
}

/* ---------- facts and states ---------- */

export function Facts({ items, className }: { items: ([ReactNode, ReactNode] | null | false)[]; className?: string }) {
  return (
    <dl className={cn('text-sm', className)}>
      {items.filter((x): x is [ReactNode, ReactNode] => !!x).map(([k, v], i) => (
        <div key={i} className="flex items-baseline justify-between gap-6 border-b border-line py-2 last:border-0">
          <dt className="shrink-0 text-ink-3">{k}</dt>
          <dd className="num min-w-0 text-end text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ title, children, action, className, icon }: { title: string; children?: ReactNode; action?: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <div className={cn('flex flex-col items-start gap-3 rounded-lg border border-dashed border-line-2 p-6', className)}>
      {icon && <div className="text-ink-3">{icon}</div>}
      <div>
        <div className="text-md font-medium text-ink">{title}</div>
        {children && <div className="mt-1 max-w-[62ch] text-sm text-ink-3">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Callout({ tone = 'info', title, children, className }: { tone?: 'info' | 'warn' | 'bad'; title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-md px-3.5 py-2.5 text-sm', tone === 'info' && 'bg-deep text-ink-2', tone === 'warn' && 'bg-[var(--ds-amber-wash)] text-ink', tone === 'bad' && 'bg-alert-wash text-ink', className)}>
      {title && <div className="mb-0.5 font-medium text-ink">{title}</div>}
      {children}
    </div>
  );
}

export function Tag({ children, className, tone }: { children: ReactNode; className?: string; tone?: 'accent' | 'amber' | 'alert' | 'mineral' }) {
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-[5px] px-1.5 text-xs',
        !tone && 'bg-deep text-ink-2 ring-1 ring-line',
        tone === 'accent' && 'bg-wash text-accent-text',
        tone === 'amber' && 'bg-[var(--ds-amber-wash)] text-[var(--ds-amber)]',
        tone === 'alert' && 'bg-alert-wash text-alert',
        tone === 'mineral' && 'bg-deep text-mineral ring-1 ring-line',
        className,
      )}
    >
      {children}
    </span>
  );
}

/* ---------- layers above the page ---------- */

export function Dialog({ open, onClose, title, children, footer, width = 560 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) {
      try {
        d.showModal();
      } catch {
        d.setAttribute('open', '');
      }
      d.querySelector<HTMLElement>('input, textarea, select')?.focus();
    }
  }, [open]);
  if (!open) return null;
  return createPortal(
    <dialog
      ref={ref}
      className="modal"
      aria-label={title}
      style={{ '--w': `${width}px` } as CSSProperties}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="flex max-h-[88dvh] flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
          <h2 className="text-lg">{title}</h2>
          <button type="button" className="icon-btn -me-2" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </dialog>,
    document.body,
  );
}

export function Menu({ trigger, children, align = 'end', label, width = 260 }: { trigger: (p: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'true' }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'start' | 'end'; label: string; width?: number }) {
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; max: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const open = pos !== null;
  const close = () => setPos(null);
  const show = () => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(width, window.innerWidth - 16);
    const toRight = (align === 'end') === (document.documentElement.dir !== 'rtl');
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, toRight ? r.right - w : r.left));
    const below = window.innerHeight - r.bottom;
    // Opens upwards when the room below is short.
    setPos(below < 260 && r.top > below ? { left, bottom: window.innerHeight - r.top + 6, max: r.top - 16 } : { left, top: r.bottom + 6, max: below - 16 });
  };
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>('button, a')?.focus({ preventScroll: true });
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        box.current?.querySelector<HTMLElement>('button')?.focus();
      }
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName) || (e.target as HTMLElement).getAttribute('role') === 'radio') return;
      const all = [...(pop.current?.querySelectorAll<HTMLElement>('button, a') ?? [])];
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (!all.length) return;
      e.preventDefault();
      all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
    };
    const y0 = box.current?.getBoundingClientRect().top ?? 0;
    // Close only when the trigger has really moved, not on the tail of an earlier scroll.
    const away = () => Math.abs((box.current?.getBoundingClientRect().top ?? 0) - y0) > 6 && close();
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  return (
    <div ref={box} className="relative shrink-0">
      {trigger({ onClick: () => (open ? close() : show()), 'aria-expanded': open, 'aria-haspopup': 'true' })}
      {pos &&
        createPortal(
          <div
            ref={pop}
            role="group"
            aria-label={label}
            className="float anim-fade fixed z-[1300] overflow-y-auto p-1.5"
            style={{ width: Math.min(width, window.innerWidth - 16), left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}
          >
            {children(close)}
          </div>,
          box.current?.closest('dialog') ?? document.body,
        )}
    </div>
  );
}

export const menuItem = 'flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-start text-sm text-ink-2 hover:bg-hover hover:text-ink';

/* ---------- table ---------- */

export type Col<T> = {
  key: string;
  header: string;
  cell: (r: T) => ReactNode;
  sort?: (r: T) => number | string | null | undefined;
  end?: boolean;
  /** Hide below this breakpoint in table mode. */
  from?: 'lg' | 'xl';
  /** Hide in the compact mobile list. */
  skipMobile?: boolean;
  width?: string;
};

export function DataTable<T>({ rows, cols, rowKey, onRow, selected, initialSort, empty, label }: { rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string; onRow?: (r: T) => void; selected?: string | null; initialSort?: { key: string; dir: 1 | -1 }; empty?: ReactNode; label: string }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(initialSort ?? null);
  const data = (() => {
    const c = sort && cols.find((x) => x.key === sort.key);
    if (!c?.sort) return rows;
    return [...rows].sort((a, b) => {
      const x = c.sort!(a);
      const y = c.sort!(b);
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (x < y ? -1 : 1) * sort!.dir;
    });
  })();
  if (!rows.length) return <>{empty ?? <Empty title="Nothing matches these filters">Try removing a filter or clearing the search.</Empty>}</>;
  const vis = (c: Col<T>) => (c.from === 'xl' ? 'hidden xl:table-cell' : c.from === 'lg' ? 'hidden lg:table-cell' : '');
  return (
    <>
      <ul className="divide-y divide-line border-y border-line md:hidden" aria-label={label}>
        {data.map((r) => {
          const k = rowKey(r);
          const inner = (
            <>
              <div className="text-base text-ink">{cols[0].cell(r)}</div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                {cols.slice(1).filter((c) => !c.skipMobile && c.header).map((c) => (
                  <div key={c.key} className="min-w-0">
                    <dt className="text-xs text-ink-3">{c.header}</dt>
                    <dd className="num min-w-0 text-ink">{c.cell(r)}</dd>
                  </div>
                ))}
              </dl>
            </>
          );
          return (
            <li key={k}>
              {onRow ? (
                <div role="button" tabIndex={0} onClick={() => onRow(r)} onKeyDown={(e) => e.key === 'Enter' && onRow(r)} className={cn('w-full cursor-pointer px-1 py-3.5 text-start', selected === k && 'bg-wash')}>
                  {inner}
                </div>
              ) : (
                <div className="px-1 py-3.5">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="tbl" aria-label={label}>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key} style={c.width ? { width: c.width } : undefined} className={cn(vis(c), c.end && '!text-end')} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  {c.sort ? (
                    <button type="button" onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key ? (s.dir === 1 ? -1 : 1) : 1 }))} className={cn('inline-flex items-center gap-1 hover:text-ink', sort?.key === c.key && 'text-ink')}>
                      {c.header}
                      {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  ) : (
                    c.header || <span className="sr-only">Actions</span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((r) => {
              const k = rowKey(r);
              return (
                <tr
                  key={k}
                  data-click={!!onRow}
                  data-on={selected === k}
                  tabIndex={onRow ? 0 : undefined}
                  onClick={onRow ? () => onRow(r) : undefined}
                  onKeyDown={onRow ? (e) => e.key === 'Enter' && e.target === e.currentTarget && onRow(r) : undefined}
                >
                  {cols.map((c) => (
                    <td key={c.key} className={cn(vis(c), c.end && 'num whitespace-nowrap text-end')}>
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Compact checkbox used by tables and filters. */
export function Checkbox({ checked, onChange, label, indeterminate, children }: { checked: boolean; onChange: (v: boolean) => void; label: string; indeterminate?: boolean; children?: ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={indeterminate ? 'mixed' : checked} aria-label={label} onClick={(e) => (e.stopPropagation(), onChange(!checked))} className="group inline-flex items-center gap-2.5 text-start">
      <span className={cn('grid size-4 shrink-0 place-items-center rounded-[4px] border transition-colors', checked || indeterminate ? 'border-accent bg-accent text-accent-ink' : 'border-line-2 bg-surface group-hover:border-ink-3')}>
        {indeterminate ? <Minus size={11} /> : checked ? <Check size={11} /> : null}
      </span>
      {children}
    </button>
  );
}
