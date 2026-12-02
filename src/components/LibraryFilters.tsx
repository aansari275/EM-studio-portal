import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, SlidersHorizontal, X } from 'lucide-react';
import {
  FILTER_KEYS, FILTER_LABELS, SORTS, activeCount, emptyFilters, facetCounts, passes, valuesOf,
  type Entry, type FilterKey, type Filters, type SortKey,
} from '../lib/libraryFacets';
import { useTabActive } from '../lib/tabContext';

const NAVY = '#2F4C69';

/** The round Filters button. Sits in the sticky strip above the tray, so it never covers it. */
export const FilterButton = forwardRef<HTMLButtonElement, {
  count: number; open: boolean; onClick: () => void; controls: string;
}>(function FilterButton({ count, open, onClick, controls }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-controls={controls}
      aria-haspopup="dialog"
      aria-label={count ? `Filters, ${count} on` : 'Filters'}
      className="pointer-events-auto relative grid h-14 w-14 place-items-center rounded-full bg-[#2F4C69] text-white shadow-[0_4px_14px_rgba(0,0,0,0.25)] transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]"
    >
      <SlidersHorizontal className="h-6 w-6" strokeWidth={1.8} />
      {count > 0 && (
        <span aria-hidden="true"
          className="absolute -right-1 -top-1 grid h-6 min-w-6 place-items-center rounded-full border-2 border-white bg-[#98671A] px-1 text-[11.5px] font-bold">
          {count}
        </span>
      )}
    </button>
  );
});

/** What each filter means in practice: how many designs carry a value at all. */
function coverage(entries: Entry[]): Record<FilterKey, number> {
  const out = Object.fromEntries(FILTER_KEYS.map((k) => [k, 0])) as Record<FilterKey, number>;
  for (const e of entries) for (const k of FILTER_KEYS) if (valuesOf(e, k).length) out[k]++;
  return out;
}

/**
 * The sort control: a native, labelled select, so keyboard, screen readers and
 * the phone's own picker all work. Changing it takes the grid back to page 1.
 */
export function SortSelect({ id, value, onChange, className = '', large = false }: {
  id: string; value: SortKey; onChange: (s: SortKey) => void; className?: string; large?: boolean;
}) {
  return (
    <span className={'items-center gap-2 ' + (className || 'flex')}>
      <label htmlFor={id} className={large
        ? 'text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500'
        : 'flex items-center gap-1 text-[12.5px] text-neutral-500'}>
        {!large && <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />}
        Sort
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as SortKey)}
        className={(large ? 'min-h-11 flex-1 px-3 text-[14px] ' : 'min-h-8 px-2 text-[12.5px] ') +
          'rounded-sm border border-neutral-200 bg-white font-semibold text-neutral-800 hover:border-neutral-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2F4C69]'}
      >
        {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
    </span>
  );
}

const ORDER: FilterKey[] = ['con', 'mat', 'col', 'yr', 'src', 'tag'];

/**
 * The filter panel: a bottom sheet on phones, a drawer on the right from md.
 * Choices are a draft until Apply; the Apply button says how many designs the
 * draft would show. Esc and a click outside close it without applying. Focus
 * stays inside while it is open and goes back to the button after.
 */
export function FilterPanel({ id, entries, applied, onApply, sort, onSort, onClose, returnFocus }: {
  id: string;
  /** The sort in force; on phones the panel offers it too (the bar above the grid hides it there). */
  sort: SortKey;
  onSort: (s: SortKey) => void;
  /** Records matching the search, before any filter. */
  entries: Entry[];
  applied: Filters;
  onApply: (f: Filters) => void;
  onClose: () => void;
  returnFocus: React.RefObject<HTMLButtonElement | null>;
}) {
  const [draft, setDraft] = useState<Filters>(applied);
  const [draftSort, setDraftSort] = useState<SortKey>(sort);
  const panel = useRef<HTMLDivElement>(null);
  const active = useTabActive();
  const counts = useMemo(() => facetCounts(entries, draft), [entries, draft]);
  const cover = useMemo(() => coverage(entries), [entries]);
  const total = useMemo(() => entries.reduce((n, e) => n + (passes(e, draft) ? 1 : 0), 0), [entries, draft]);

  useEffect(() => {
    const el = panel.current;
    el?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const back = returnFocus.current;
    return () => { back?.focus(); };
  }, [returnFocus]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>('button, input, select, [tabindex]:not([tabindex="-1"])')]
        .filter((x) => !x.hasAttribute('disabled'));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, onClose]);

  const toggle = (k: FilterKey, v: string) =>
    setDraft((d) => ({ ...d, [k]: d[k].includes(v) ? d[k].filter((x) => x !== v) : [...d[k], v] }));

  const valuesFor = (k: FilterKey): [string, number][] => {
    const m = new Map(counts[k]);
    for (const v of draft[k]) if (!m.has(v)) m.set(v, 0);
    const list = [...m.entries()];
    if (k === 'yr') return list.sort((a, b) => (a[0] < b[0] ? 1 : -1));
    return list.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const pct = (k: FilterKey) => (entries.length ? Math.round((cover[k] / entries.length) * 100) : 0);

  return (
    <div className="fixed inset-0 z-[60]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="absolute inset-0 bg-black/30" aria-hidden="true" onMouseDown={onClose} />
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="absolute inset-x-0 bottom-0 flex max-h-[88vh] flex-col rounded-t-xl bg-white shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[400px] md:rounded-none"
      >
        <div className="flex items-center gap-3 border-b border-neutral-100 px-5 py-4">
          <h2 id={`${id}-title`} className="font-serif text-[21px]">Filters</h2>
          <span className="text-[12.5px] text-neutral-500">{activeCount(draft) ? `${activeCount(draft)} on` : 'None on'}</span>
          <div className="flex-1" />
          <button type="button" onClick={onClose} aria-label="Close filters" data-autofocus
            className="grid h-11 w-11 place-items-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-2">
          <SortSelect id={`${id}-sort`} value={draftSort} onChange={setDraftSort} large
            className="flex border-b border-neutral-100 py-3 sm:hidden" />
          <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-neutral-100 py-2 text-[14px]">
            <input type="checkbox" checked={draft.photos} onChange={() => setDraft((d) => ({ ...d, photos: !d.photos }))}
              className="h-5 w-5 accent-[#2F4C69]" />
            Needs photos only
          </label>
          {ORDER.map((k) => {
            const vals = valuesFor(k);
            if (!vals.length) return null;
            return (
              <fieldset key={k} className="border-b border-neutral-100 py-3">
                <legend className="float-left w-full pb-1">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">{FILTER_LABELS[k]}</span>
                  {k !== 'src' && k !== 'tag' && (
                    <span className="ml-2 text-[11px] text-neutral-400">recorded on {pct(k)}% of designs</span>
                  )}
                </legend>
                <div className="clear-both grid grid-cols-2 gap-x-3">
                  {vals.map(([v, n]) => (
                    <label key={v} className={'flex min-h-11 cursor-pointer items-center gap-2.5 text-[13.5px] ' + (n === 0 && !draft[k].includes(v) ? 'text-neutral-300' : 'text-neutral-800')}>
                      <input type="checkbox" checked={draft[k].includes(v)} onChange={() => toggle(k, v)}
                        className="h-5 w-5 shrink-0 accent-[#2F4C69]" />
                      <span className="min-w-0 flex-1 truncate">{v}</span>
                      <span className="text-[11.5px] tabular-nums text-neutral-400">{n.toLocaleString()}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </div>

        <div className="flex items-center gap-3 border-t border-neutral-200 px-5 py-4">
          <button type="button" onClick={() => setDraft(emptyFilters())} disabled={!activeCount(draft)}
            className="min-h-11 px-2 text-[13.5px] font-semibold text-neutral-600 hover:text-neutral-900 disabled:opacity-40">
            Clear all
          </button>
          <div className="flex-1" />
          <button type="button" onClick={() => { onApply(draft); if (draftSort !== sort) onSort(draftSort); onClose(); }}
            className="min-h-11 rounded-sm px-5 text-[13.5px] font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ background: NAVY, outlineColor: NAVY }}>
            Show {total.toLocaleString()} {total === 1 ? 'design' : 'designs'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The filters in force, each removable, above the grid. */
export function ActiveFilters({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  if (!activeCount(filters)) return null;
  const chip = (key: string, label: string, onRemove: () => void) => (
    <button key={key} type="button" onClick={onRemove} aria-label={`Remove filter ${label}`}
      className="flex min-h-8 items-center gap-1.5 rounded-full border border-[#2F4C69]/30 bg-[#2F4C69]/[0.06] py-1 pl-3 pr-2 text-[12.5px] text-[#2F4C69] hover:border-[#2F4C69] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]">
      {label}
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 pt-4" aria-label="Filters on">
      {filters.photos && chip('photos', 'Needs photos', () => onChange({ ...filters, photos: false }))}
      {FILTER_KEYS.flatMap((k) =>
        filters[k].map((v) => chip(`${k}:${v}`, `${FILTER_LABELS[k]}: ${v}`,
          () => onChange({ ...filters, [k]: filters[k].filter((x) => x !== v) })))
      )}
      <button type="button" onClick={() => onChange(emptyFilters())}
        className="min-h-8 px-2 text-[12.5px] font-semibold text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline">
        Clear all
      </button>
    </div>
  );
}
