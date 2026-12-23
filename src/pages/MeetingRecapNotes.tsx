import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ImagePlus, Plus, Search } from 'lucide-react';
import { ACCEPT } from '../lib/imageIntake';
import { CHANGE_WORDS, hasNotes, readPrice, rugName, shotsOf, strokePath, studioUrl, type ChangeKind, type Ink, type RecapDoc, type RecapHead, type RecapPhoto, type Rug, type RugChange } from '../lib/recap';
import { findShots } from '../lib/recapIO';

/**
 * The notes of the meeting beside what the buyer reads (owner, 23 Dec 2026: "she also needs to incorporate all the meeting
 * notes that I've taken. For example, this particular design, change this color, or this design in these colorways. Or this
 * design color reference color from this other design"). His notes are shown as he made them and cannot be changed here; the
 * changes written from them are kept apart, and only those reach the buyer. The quote price is the only price on this page.
 */
const BTN = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-sm px-3 py-2 text-[13px] border border-neutral-300 text-neutral-800 hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69] disabled:opacity-50';
const LINE = 'w-full border-b border-neutral-300 bg-transparent py-1.5 text-[14px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-[#2F4C69]';
const KIND: Partial<Record<RecapPhoto['kind'], string>> = { front: 'Drawn on the front', back: 'Drawn on the back', extra: 'Drawn on a photo', studio: 'Drawn on the Library photo', clean: 'Drawn on the proper photo', design: 'Design reference', colour: 'Colour reference', note: 'Handwritten' };

export function InkArt({ ink, over = false }: { ink: Ink; over?: boolean }) {
  return (
    <svg viewBox={`0 0 1000 ${Math.round(1000 * ink.r)}`} preserveAspectRatio={over ? 'none' : 'xMidYMid meet'} className={over ? 'pointer-events-none absolute inset-0 h-full w-full' : 'h-full w-full bg-white'} role={over ? undefined : 'img'} aria-label={over ? undefined : 'Handwritten note'} aria-hidden={over || undefined}>
      {ink.s.map((s, i) => <path key={i} fill={s.c} d={strokePath(s, 1000)} />)}
    </svg>
  );
}
/** A photo with his drawing on it, or a handwritten page. */
export function Marked({ p, big = false }: { p: RecapPhoto; big?: boolean }) {
  if (p.kind === 'note') return p.ink ? <InkArt ink={p.ink} /> : null;
  const src = big ? p.url : p.thumb || p.url;
  if (!src) return null;
  if (!p.ink?.s?.length || !p.w || !p.h) return <img src={src} alt="" loading="lazy" className="h-full w-full object-contain" />;
  return <span className="relative mx-auto block h-full max-w-full" style={{ aspectRatio: `${p.w}/${p.h}` }}><img src={src} alt="" loading="lazy" className="h-full w-full" /><InkArt ink={p.ink} over /></span>;
}
const Paper = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="self-start rounded-sm border border-[#e3cfa4] bg-[#fdf8ec] p-4"><h3 className="text-[12.5px] font-semibold text-[#8a4b12]">{title}</h3>{children}</section>
);
const Said = ({ children, label }: { children: ReactNode; label?: string }) => <blockquote className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-neutral-900 [overflow-wrap:anywhere]">{label && <span className="block text-[12px] text-neutral-500">{label}</span>}{children}</blockquote>;
function Pictures({ list, onBig, under }: { list: RecapPhoto[]; onBig: (p: RecapPhoto, title: string) => void; under?: (p: RecapPhoto) => ReactNode }) {
  if (!list.length) return null;
  return (
    <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(100px,1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(130px,160px))]">
      {list.map((p) => { const said = p.kind === 'studio' ? null : p.caption, t = said || KIND[p.kind] || 'Photo'; return (
        <li key={p.id} className="min-w-0">
          <button type="button" aria-label={`${t}, see it large`} onClick={() => onBig(p, t)} className="block aspect-square w-full overflow-hidden rounded-sm border border-neutral-200 bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]"><Marked p={p} /></button>
          <span className="mt-1 block text-[12px] font-semibold">{KIND[p.kind]}</span>
          {said && <span className="block text-[12px] text-neutral-500 [overflow-wrap:anywhere]">{said}</span>}
          {under?.(p)}
        </li>); })}
    </ul>
  );
}
export function MeetingNotes({ recap, photos, onBig }: { recap: RecapHead; photos: RecapPhoto[]; onBig: (p: RecapPhoto, title: string) => void }) {
  const pages = photos.filter((p) => p.kind === 'note' && !p.item_id && !!p.ink?.s?.length);
  if (!recap.note_private && !recap.note_buyer && !pages.length) return null;
  return <div className="mt-6"><Paper title="Abdul’s notes on the whole meeting">{recap.note_private && <Said>{recap.note_private}</Said>}{recap.note_buyer && <Said label="At the top of the buyer’s link">{recap.note_buyer}</Said>}<Pictures list={pages} onBig={onBig} /></Paper></div>;
}

export type EditChanges = (edit: (now: RugChange[]) => RugChange[]) => void;
/** One rug: his notes on the left, what the buyer reads and the quote price on the right. */
export function RugWork({ doc, r, off, onBig, onEdit, onPic, onQuote, onDone }: {
  doc: RecapDoc; r: Rug; off: boolean; onBig: (p: RecapPhoto, title: string) => void; onEdit: EditChanges; onPic: (c: RugChange) => void; onQuote: (usd: number | null, unit: 'sqm' | 'sqft') => void; onDone: (done: boolean) => void;
}) {
  const i = r.item, list = i.changes ?? [], noted = hasNotes(r);
  const add = (c: Partial<RugChange> & { what: ChangeKind }) => { const one = { ...c, id: crypto.randomUUID() }; onEdit((now) => [...now, one]); if (c.what === 'from') onPic(one); };
  const set = (id: string, f: Partial<RugChange>) => onEdit((now) => now.map((c) => (c.id === id ? { ...c, ...f } : c)));
  return (
    <div className={'grid gap-5 md:col-span-2 ' + (noted ? 'md:grid-cols-2' : '')} data-work={i.id}>
      {noted && <Paper title="Abdul’s notes on this rug">
        {i.note_private && <Said>{i.note_private}</Said>}
        {i.note_buyer && <Said label="The buyer reads this too">{i.note_buyer}</Said>}
        <Pictures list={[...r.refs, ...r.drawn, ...r.pages]} onBig={onBig} under={(p) => p.kind === 'colour' && !list.some((c) => c.photo === p.id) && <button type="button" onClick={() => add({ what: 'colourway', name: p.caption, photo: p.id })} className="min-h-[36px] text-left text-[12px] font-semibold text-[#2F4C69] underline underline-offset-2">Add as a colourway</button>} />
        <button type="button" aria-pressed={!!i.notes_in} onClick={() => onDone(!i.notes_in)} className={BTN + ' mt-4 bg-white ' + (i.notes_in ? '' : 'border-[#2F4C69] font-semibold text-[#2F4C69]')}>{i.notes_in && <Check className="h-4 w-4" aria-hidden />}{i.notes_in ? 'Notes are in' : 'Notes are worked in'}</button>
      </Paper>}
      <section>
        <h3 className="text-[12.5px] font-semibold text-neutral-700">Changes the buyer sees</h3>
        <ul>{list.map((c) => (
          <li key={c.id} data-change={c.what} className="grid grid-cols-[84px_1fr] gap-3 border-b border-neutral-200 py-3">
            <button type="button" onClick={() => onPic(c)} aria-label={c.photo || c.studio ? 'Change the picture beside it' : 'Put a picture beside it'} className="block h-[84px] w-[84px] overflow-hidden rounded-sm border border-neutral-300 bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]"><ChangePic doc={doc} c={c} /></button>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold [overflow-wrap:anywhere]">{CHANGE_WORDS[c.what]}{c.what === 'from' && c.style ? `: ${c.style}` : ''}</p>
              {(c.what === 'colourway' || c.what === 'from') && <Line value={c.name ?? ''} label="Name of the colour" hint="Name of the colour, like Rust" max={80} onSave={(v) => set(c.id, { name: v })} />}
              <Line area value={c.text ?? ''} label={CHANGE_WORDS[c.what]} hint={ASK[c.what]} max={500} onSave={(v) => set(c.id, { text: v })} />
              <button type="button" onClick={() => onEdit((now) => now.filter((x) => x.id !== c.id))} className="min-h-[36px] text-[12.5px] text-red-700 underline underline-offset-2">Remove</button>
            </div>
          </li>))}</ul>
        <div className="mt-3 flex flex-wrap gap-2">{(['colour', 'colourway', 'from', 'other'] as const).map((w) => <button key={w} type="button" onClick={() => add({ what: w })} className={BTN}><Plus className="h-3.5 w-3.5" aria-hidden />{CHANGE_WORDS[w]}</button>)}</div>
        <QuoteBox i={i} off={off} onQuote={onQuote} />
      </section>
    </div>
  );
}
const ASK: Record<ChangeKind, string> = { colour: 'Change the beige ground to rust', colourway: 'Anything to add, like the border stays ivory', from: 'Where the colour goes, like the border', other: 'What the buyer wants changed' };
function ChangePic({ doc, c }: { doc: RecapDoc; c: RugChange }) {
  const p = c.photo ? doc.photos.find((x) => x.id === c.photo) : undefined, src = p ? p.thumb || p.url : c.studio ? studioUrl(c.studio) : null;
  return src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center content-center gap-1 text-[11.5px] text-neutral-500"><ImagePlus className="h-5 w-5" strokeWidth={1.4} aria-hidden />Picture</span>;
}
/** Saved when she leaves the box; the typed words stay until the ERP has them. */
function Line({ value, label, hint, max, area = false, onSave }: { value: string; label: string; hint: string; max: number; area?: boolean; onSave: (v: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null), [was, setWas] = useState(value);
  if (was !== value) { setWas(value); if (typed !== null && typed.trim() === value) setTyped(null); }
  const p = { value: typed ?? value, maxLength: max, 'aria-label': label, placeholder: hint, className: LINE + ' mt-1', onBlur: () => { if (typed !== null && typed.trim() !== value) onSave(typed.trim()); } };
  return area ? <textarea {...p} rows={2} onChange={(e) => setTyped(e.target.value)} /> : <input {...p} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}
function QuoteBox({ i, off, onQuote }: { i: Rug['item']; off: boolean; onQuote: (usd: number | null, unit: 'sqm' | 'sqft') => void }) {
  const now = i.quote_usd ? String(Number(i.quote_usd)) : '', [typed, setTyped] = useState<string | null>(null), [bad, setBad] = useState(false), unit = i.quote_unit ?? 'sqm', [was, setWas] = useState(now);
  if (was !== now) { setWas(now); setTyped(null); }
  const save = () => { if (typed === null) return; const p = readPrice(typed); setBad(p === 'bad'); if (p === 'bad') return; if (String(p ?? '') === now) setTyped(null); else onQuote(p, unit); };
  return (
    <div className="mt-6 border-t border-neutral-200 pt-4">
      <h3 className="text-[12.5px] font-semibold text-neutral-700">Quote price for the buyer</h3>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <span className="text-[14px] text-neutral-600">US$</span>
        <input value={typed ?? now} inputMode="decimal" placeholder="0.00" aria-label={`Quote price in US dollars, ${i.style_no ?? 'rug'}`} onChange={(e) => setTyped(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} className={LINE + ' max-w-[120px] text-[17px]'} />
        <div role="group" aria-label="Unit" className="flex">{(['sqm', 'sqft'] as const).map((u) => <button key={u} type="button" aria-pressed={unit === u} onClick={() => onQuote(i.quote_usd ? Number(i.quote_usd) : null, u)} className="min-h-[40px] border border-neutral-300 px-3 text-[13px] first:rounded-l-sm last:-ml-px last:rounded-r-sm aria-pressed:border-[#2F4C69] aria-pressed:bg-[#2F4C69] aria-pressed:text-white">{u === 'sqm' ? 'sq m' : 'sq ft'}</button>)}</div>
      </div>
      <p className={'mt-2 text-[12.5px] ' + (bad ? 'text-red-700' : 'text-neutral-500')} role={bad ? 'alert' : undefined}>{bad ? 'Type the price as a number, like 142 or 95.50.' : off ? 'Abdul has switched the prices off for the buyer.' : now ? `Shows on the buyer’s link and in the files.${i.quote_by && i.quote_by !== 'EM Studio' ? ` Typed by ${i.quote_by}.` : ''}` : 'Type it once Abdul gives you the price.'}</p>
    </div>
  );
}

const Tile = ({ src, title, sub, onClick }: { src: string; title: string; sub?: string | null; onClick: () => void }) => (
  <li><button type="button" onClick={onClick} data-ref={title} className="block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]"><img src={src} alt="" loading="lazy" className="aspect-square w-full rounded-sm bg-neutral-100 object-cover" /><span className="mt-1.5 block text-[12px] font-semibold [overflow-wrap:anywhere]">{title}</span>{sub && <span className="block text-[12px] text-neutral-500">{sub}</span>}</button></li>);
const H = ({ children }: { children: ReactNode }) => <h3 className="mb-2 mt-6 text-[13px] font-semibold first:mt-0">{children}</h3>;
const GRID = 'grid grid-cols-3 gap-4 sm:grid-cols-5';

/** The picture beside a change: his references first, then the other rugs of the meeting, the Library, or a file. */
export function RefPicker({ doc, rugs, r, c, onPick, onFile }: { doc: RecapDoc; rugs: Rug[]; r: Rug; c: RugChange; onPick: (f: Partial<RugChange>) => void; onFile: (f: File) => void }) {
  const file = useRef<HTMLInputElement>(null), [term, setTerm] = useState(''), [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(term.trim()), 300); return () => clearTimeout(t); }, [term]);
  const found = useQuery({ queryKey: ['recap-shots', q], queryFn: () => findShots(q), enabled: q.length > 1 });
  const shots = (found.data ?? []).flatMap((d) => shotsOf(d).map((s) => ({ ...s, no: s.style ?? d.design_no ?? '' }))).slice(0, 24);
  const own = c.what === 'from' ? [] : [...r.refs, ...doc.photos.filter((p) => p.item_id === r.item.id && p.kind === 'extra')];
  const others = rugs.filter((x) => x.item.id !== r.item.id && (x.proper || x.front?.url));
  const other = (x: Rug) => onPick({ ...(x.item.front_pick === 'studio' && x.item.studio_photo ? { studio: x.item.studio_photo, photo: null } : { photo: (x.item.front_pick === 'clean' ? x.uploaded : x.front)?.id ?? null, studio: null }), ...(c.what === 'from' ? { style: x.item.style_no, ...(c.name ? {} : { name: x.item.colour }) } : {}) });
  return (
    <>
      {own.length > 0 && <><H>From the meeting, on this rug</H><ul className={GRID}>{own.map((p) => <Tile key={p.id} src={p.thumb || p.url || ''} title={p.caption || KIND[p.kind] || 'Photo'} onClick={() => onPick({ photo: p.id, studio: null, ...(!c.name && c.what === 'colourway' ? { name: p.caption } : {}) })} />)}</ul></>}
      {others.length > 0 && <><H>Other rugs of this meeting</H><ul className={GRID}>{others.map((x) => <Tile key={x.item.id} src={x.proper?.src ?? x.front?.thumb ?? x.front?.url ?? ''} title={rugName(x)} sub={x.item.colour} onClick={() => other(x)} />)}</ul></>}
      <H>From the Library, or a file</H>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[220px] flex-1 items-center gap-2 border-b border-neutral-300 pb-2 focus-within:border-[#2F4C69]"><Search className="h-4 w-4 text-neutral-400" aria-hidden /><input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Style number, colour or construction" aria-label="Find a Library photo" className="w-full bg-transparent text-sm outline-none" /></label>
        <button type="button" onClick={() => file.current?.click()} className={BTN}><ImagePlus className="h-4 w-4" aria-hidden />Upload</button>
        {(c.photo || c.studio) && <button type="button" onClick={() => onPick({ photo: null, studio: null })} className={BTN}>No picture</button>}
        <input ref={file} type="file" accept={ACCEPT} hidden data-testid="ref-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
      </div>
      {q.length > 1 && <div className="mt-4 min-h-[120px]" aria-live="polite">{found.isPending ? <p className="text-[13px] text-neutral-500">Looking…</p> : found.isError ? <p className="text-[13px] text-red-700" role="alert">{found.error.message}</p> : !shots.length ? <p className="text-[13px] text-neutral-500">No Library photo for these words.</p>
        : <ul className={GRID}>{shots.map((s) => <Tile key={s.no + s.photo} src={studioUrl(s.photo)} title={s.no} sub={s.colour} onClick={() => onPick({ studio: s.photo, photo: null, ...(c.what === 'from' ? { style: s.no } : {}), ...(!c.name && (c.what === 'from' || c.what === 'colourway') ? { name: s.colour } : {}) })} />)}</ul>}</div>}
    </>
  );
}
