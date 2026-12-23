import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ImagePlus, Images, Search, X } from 'lucide-react';
import { ACCEPT } from '../lib/imageIntake';
import { useTabActive, useUnsavedWork } from '../lib/tabContext';
import { dayWords, fieldChange, needsNotes, needsPhoto, placeWords, rugName, rugsOf, shotsOf, studioUrl, todoWords, type Field, type RecapDoc, type RecapPhoto, type RecapRow, type Rug, type RugChange, type StudioShot } from '../lib/recap';
import { editChanges, findShots, getRecap, listRecaps, putChangePhoto, putPhoto, putStudioPhoto, saveRecap, RecapError, type Changes } from '../lib/recapIO';
import { Marked, MeetingNotes, RefPicker, RugWork } from './MeetingRecapNotes';
import { useRecapAccess } from '../lib/useRecapAccess';
import { Working } from '../components/Working';

/**
 * Meeting Recap: the photos of the buyer meetings kept in the EMPL ERP. Every rug shows the photo from the meeting beside
 * the proper one; the proper one is uploaded here or picked from the Library's photos, and it shows at once in the ERP, on
 * the buyer's link and in the PDF and PowerPoint. Beside them stand Abdul's notes, the changes written from them, and the
 * quote price (MeetingRecapNotes.tsx). Costings never come here (lib/recap.ts says how).
 */
const BTN = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-sm px-3.5 py-2 text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69] disabled:opacity-50 ';
const MAIN = BTN + 'bg-[#2F4C69] font-semibold text-white hover:bg-[#243b52]';
const QUIET = BTN + 'border border-neutral-300 text-neutral-800 hover:bg-neutral-50';

export function MeetingRecap() {
  const [params, setParams] = useSearchParams();
  const id = params.get('m');
  const access = useRecapAccess();
  const open = useCallback((m: string | null) => setParams(m ? { m } : {}), [setParams]);
  let body: ReactNode;
  if (access.isPending) body = <Quiet>Opening…</Quiet>;
  else if (access.isError) body = <Problem error={access.error} onRetry={() => void access.refetch()} />;
  else if (!access.data) body = <Quiet>This login does not open the meeting recaps. Abdul can add it in the ERP, under Setup, Settings, Meeting recap photos in EM Studio.</Quiet>;
  else body = id ? <Meeting key={id} id={id} onBack={() => open(null)} /> : <List onOpen={open} />;
  return (
    <div className="min-h-full bg-white pb-20 text-neutral-900">
      <div className="mx-auto w-full max-w-[1180px] px-4 sm:px-7">{body}</div>
    </div>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="max-w-lg py-16 text-sm text-neutral-500">{children}</p>;
function Problem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="py-16" role="alert">
      <p className="text-sm text-red-700">{error instanceof Error ? error.message : 'This did not open.'}</p>
      <button type="button" onClick={onRetry} className={QUIET + ' mt-4'}>Try again</button>
    </div>
  );
}

// ---------------------------------------------------------------- the meetings
function List({ onOpen }: { onOpen: (id: string) => void }) {
  const active = useTabActive();
  const [term, setTerm] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(term.trim()), 300); return () => clearTimeout(t); }, [term]);
  const rows = useQuery({ queryKey: ['recaps', q], queryFn: () => listRecaps(q), staleTime: 0, refetchInterval: active ? 60_000 : false, placeholderData: (d) => d });
  return (
    <>
      <h1 className="mt-8 font-serif text-[26px] font-normal">Meeting Recap</h1>
      <p className="mt-1 text-sm text-neutral-500">Buyer meetings from the ERP. Put in the proper photos, work Abdul's notes in and type the quote price. The buyer's link and presentation change with them.</p>
      <label className="mt-6 flex max-w-md items-center gap-2 border-b border-neutral-300 pb-2 focus-within:border-[#2F4C69]">
        <Search className="h-4 w-4 text-neutral-400" aria-hidden />
        <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="City, style number or colour" aria-label="Find a meeting" className="w-full bg-transparent text-sm outline-none" />
      </label>
      {rows.isPending ? <Quiet>Loading…</Quiet>
        : rows.isError && !rows.data ? <Problem error={rows.error} onRetry={() => void rows.refetch()} />
        : !rows.data?.length ? <Quiet>{q ? 'No meeting holds these words.' : 'No meetings yet. A meeting shows here as soon as its first photos are in the ERP.'}</Quiet>
        : <ul className="mt-8 grid gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">{rows.data.map((r) => <Card key={r.id} r={r} onOpen={() => onOpen(r.id)} />)}</ul>}
    </>
  );
}
function Card({ r, onOpen }: { r: RecapRow; onOpen: () => void }) {
  const todo = (!r.photos_done_at && r.todo > 0) || !!r.notes;
  return (
    <li>
      <button type="button" onClick={onOpen} data-recap={r.id} className="group block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2F4C69]">
        <span className="grid aspect-[4/3] grid-cols-2 gap-1 overflow-hidden rounded-sm bg-neutral-100">
          {r.covers.slice(0, r.covers.length >= 4 ? 4 : 1).map((c, i, all) => (
            <img key={c} src={studioUrl(c)} alt="" loading="lazy" className={'h-full min-h-0 w-full object-cover transition-opacity group-hover:opacity-90 ' + (all.length === 1 ? 'col-span-2' : i > 1 ? 'row-start-2' : '')} />
          ))}
        </span>
        <span className="mt-3 flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate font-serif text-[18px]">{r.buyer || 'Buyer not set'}</span>
          <span className={'shrink-0 text-[12.5px] ' + (todo ? 'font-semibold text-[#8a4b12]' : 'text-neutral-500')}>{todoWords(r)}</span>
        </span>
        <span className="mt-0.5 block text-[13px] text-neutral-500">{dayWords(r.meeting_date)}, {placeWords(r)}</span>
      </button>
    </li>
  );
}

// ---------------------------------------------------------------- one meeting
type Busy = { label: string } | { bad: string; again: () => void };

function Meeting({ id, onBack }: { id: string; onBack: () => void }) {
  const qc = useQueryClient();
  const active = useTabActive();
  const key = ['recap', id];
  const [busy, setBusy] = useState<Record<string, Busy | undefined>>({});
  const working = Object.values(busy).some((b) => b && 'label' in b);
  const failed = Object.values(busy).some((b) => b && 'bad' in b);
  const q = useQuery({ queryKey: key, queryFn: () => getRecap(id), staleTime: 0, refetchInterval: active && !working ? 60_000 : false });
  const [all, setAll] = useState(false);
  // every rug that was still to do in this visit: it stays on the screen once its photo is in, so she sees it land
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set());
  const [pick, setPick] = useState<string | null>(null);
  const [big, setBig] = useState<{ src?: string; photo?: RecapPhoto; title: string } | null>(null);
  const [ref, setRef] = useState<{ rug: string; c: RugChange } | null>(null);
  useUnsavedWork(working ? 'A photo is still being saved. Closing now loses it.' : failed ? 'Something here is not saved yet. Closing now loses it.' : null);

  /** One change: words on the rug while it runs, the whole recap when it is in, and the same change again when it failed. */
  const run = useCallback((what: string, first: string, job: (say: (s: string) => void) => Promise<RecapDoc>) => {
    const go = async () => {
      const say = (label: string) => setBusy((b) => ({ ...b, [what]: { label } }));
      say(first);
      try {
        const d = await job(say);
        await qc.cancelQueries({ queryKey: ['recap', id] });
        qc.setQueryData(['recap', id], d);
        setBusy((b) => ({ ...b, [what]: undefined }));
        void qc.invalidateQueries({ queryKey: ['recaps'] });
      } catch (e) {
        setBusy((b) => ({ ...b, [what]: { bad: e instanceof Error && e.message ? e.message : 'This was not saved.', again: () => void go() } }));
      }
    };
    void go();
  }, [id, qc]);
  const save = useCallback((what: string, c: Changes) => run(what, 'Saving', () => saveRecap(id, c)), [id, run]);
  const upload = useCallback((itemId: string, file: File) => {
    const photoId = crypto.randomUUID();
    run(itemId, 'Opening', (say) => putPhoto(id, itemId, photoId, file, say));
  }, [id, run]);
  const choose = useCallback((itemId: string, s: StudioShot) => run(itemId, 'Fetching the photo', (say) => putStudioPhoto(id, itemId, s, say)), [id, run]);

  if (q.isPending) return <><Back onBack={onBack} /><Quiet>Opening the meeting…</Quiet></>;
  if (!q.data) return <><Back onBack={onBack} /><Problem error={q.error} onRetry={() => void q.refetch()} /></>;
  const gone = q.error instanceof RecapError && q.error.status === 404;
  const r = q.data.recap, rugs = rugsOf(q.data), photo = rugs.filter((x) => needsPhoto(x.item)).length, notes = rugs.filter(needsNotes).length, todo = rugs.filter((x) => needsPhoto(x.item) || needsNotes(x)), left = todo.length, done = !!r.photos_done_at;
  if (todo.some((x) => !mine.has(x.item.id))) setMine(new Set([...mine, ...todo.map((x) => x.item.id)]));
  const some = rugs.filter((x) => mine.has(x.item.id)), shown = all || !some.length ? rugs : some, picked = rugs.find((x) => x.item.id === pick), refRug = ref && rugs.find((x) => x.item.id === ref.rug);
  const seeBig = (p: RecapPhoto, title: string) => setBig({ photo: p, title });
  const edit = (itemId: string, f: (now: RugChange[]) => RugChange[]) => run(itemId + 'c', 'Saving', () => editChanges(id, itemId, f));
  return (
    <>
      <Back onBack={onBack} />
      <div className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="font-serif text-[26px] font-normal [overflow-wrap:anywhere]">{r.buyer || 'Buyer not set'}</h1>
          <p className="mt-0.5 text-sm text-neutral-500">{dayWords(r.meeting_date)}, {placeWords(r)}, {rugs.length} {rugs.length === 1 ? 'rug' : 'rugs'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {some.length > 0 && some.length < rugs.length && <button type="button" aria-pressed={all} onClick={() => setAll((v) => !v)} className={QUIET}>{all ? 'Only the ones to do' : 'Show all rugs'}</button>}
          {rugs.length > 0 && <button type="button" disabled={!!busy.done && 'label' in busy.done} onClick={() => save('done', { recap: { photos_done: !done } })} className={done ? QUIET : MAIN}>{done && <Check className="h-4 w-4" aria-hidden />}{done ? 'Photos done' : 'Photos are done'}</button>}
        </div>
      </div>
      <p className="mt-5 border-y border-neutral-200 py-3 text-[13.5px]" aria-live="polite" data-left={left}>
        {gone ? 'This meeting was taken off in the ERP.' : !rugs.length ? 'No rugs on this meeting yet.' : left ? `${[photo ? `${photo} of ${rugs.length} ${rugs.length === 1 ? 'rug still needs a proper photo' : 'rugs still need a proper photo'}` : '', notes ? `${notes} ${notes === 1 ? 'rug has' : 'rugs have'} notes to work in` : ''].filter(Boolean).join(', ')}.` : 'Every rug is ready.'}
        {working && <span className="ml-2 text-neutral-500">Saving…</span>}
      </p>
      <Failed b={busy.done} />
      <MeetingNotes recap={r} photos={q.data.photos} onBig={seeBig} />
      <ul>
        {shown.map((x) => <Row key={x.item.id} r={x} busy={busy[x.item.id]} words={busy[x.item.id + 'w']} onPick={() => setPick(x.item.id)} onBig={(src, title) => setBig({ src, title })}
          onFile={(f) => upload(x.item.id, f)} onKeep={() => save(x.item.id, { items: [{ id: x.item.id, photo_ok: true }] })}
          onWord={(k, v) => save(x.item.id + 'w', { items: [fieldChange(x.item, k, v)] })}>
          <RugWork doc={q.data} r={x} off={r.show_quotes === false} onBig={seeBig} onEdit={(f) => edit(x.item.id, f)} onPic={(c) => setRef({ rug: x.item.id, c })}
            onQuote={(usd, unit) => save(x.item.id + 'q', { items: [{ id: x.item.id, quote_usd: usd, quote_unit: unit }] })} onDone={(done) => save(x.item.id + 'n', { items: [{ id: x.item.id, notes_in: done }] })} />
          {['c', 'q', 'n'].map((k) => <Failed key={k} b={busy[x.item.id + k]} />)}
        </Row>)}
      </ul>
      {picked && <Picker rug={picked} onClose={() => setPick(null)} onFile={(f) => { upload(picked.item.id, f); setPick(null); }} onShot={(s) => { choose(picked.item.id, s); setPick(null); }}
        onUse={(front) => { save(picked.item.id, { items: [{ id: picked.item.id, front_pick: front, ...(front === 'meeting' ? { photo_ok: true } : {}) }] }); setPick(null); }} />}
      {big && <Sheet title={big.title} onClose={() => setBig(null)}>{big.photo ? <div className="mx-auto h-[72vh] max-w-full"><Marked p={big.photo} big /></div> : <img src={big.src} alt={big.title} className="mx-auto max-h-[75vh] max-w-full object-contain" />}</Sheet>}
      {ref && refRug && <Sheet title={ref.c.what === 'from' ? 'Colour from which design?' : 'Picture beside this change'} onClose={() => setRef(null)}><RefPicker doc={q.data} rugs={rugs} r={refRug} c={ref.c}
        onPick={(f) => { edit(ref.rug, (now) => now.map((c) => (c.id === ref.c.id ? { ...c, ...f } : c))); setRef(null); }}
        onFile={(file) => { const photoId = crypto.randomUUID(); run(ref.rug + 'c', 'Opening', (say) => putChangePhoto(id, ref.rug, photoId, file, (now) => now.map((c) => (c.id === ref.c.id ? { ...c, photo: photoId, studio: null } : c)), say)); setRef(null); }} /></Sheet>}
    </>
  );
}
const Back = ({ onBack }: { onBack: () => void }) => (
  <button type="button" onClick={onBack} className="-ml-2 mt-6 inline-flex min-h-[40px] items-center gap-1.5 rounded px-2 text-[13px] text-neutral-600 hover:text-neutral-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]">
    <ArrowLeft className="h-4 w-4" aria-hidden />All meetings
  </button>
);
function Failed({ b }: { b: Busy | undefined }) {
  if (!b || !('bad' in b)) return null;
  return <p role="alert" className="mt-2 text-[13px] text-red-700">{b.bad} <button type="button" onClick={b.again} className="min-h-[32px] font-semibold underline underline-offset-2">Try again</button></p>;
}

const FIELDS: [Field, string][] = [['style_no', 'Style'], ['colour', 'Colour'], ['material', 'Material'], ['size', 'Size']];
function Row({ r, busy, words, onPick, onBig, onFile, onKeep, onWord, children }: {
  r: Rug; busy: Busy | undefined; words: Busy | undefined; onPick: () => void; onBig: (src: string, title: string) => void; onFile: (f: File) => void; onKeep: () => void; onWord: (k: Field, v: string) => void; children?: ReactNode;
}) {
  const [over, setOver] = useState(false), name = rugName(r), running = busy && 'label' in busy ? busy : null, i = r.item;
  const tile = 'relative block aspect-square w-full overflow-hidden rounded-sm bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]';
  return (
    <li data-rug={i.id} className="grid gap-x-6 gap-y-4 border-b border-neutral-200 py-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
        {([['From the meeting', r.front], ['Back', r.back]] as const).map(([t, p]) => (
          <figure key={t}>
            {p?.url ? <button type="button" className={tile} aria-label={`${name}, ${t.toLowerCase()}, see it large`} onClick={() => onBig(p.url!, `${name}, ${t.toLowerCase()}`)}><img src={p.thumb || p.url} alt="" loading="lazy" className="h-full w-full object-cover" /></button>
              : <span className={tile + ' grid place-items-center text-[12px] text-neutral-400'}>None</span>}
            <figcaption className="mt-1.5 text-[12px] text-neutral-500">{t}</figcaption>
          </figure>
        ))}
        <figure onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !running) onFile(f); }}>
          <button type="button" disabled={!!running} onClick={onPick} aria-label={r.proper ? `${name}, change the proper photo` : `${name}, add the proper photo`}
            className={tile + (over ? ' ring-2 ring-[#2F4C69]' : r.proper ? '' : ' border border-dashed border-[#8a4b12]/60 bg-[#fdf8f1]')}>
            {r.proper && <img src={r.proper.src} alt={`${name}, proper photo`} loading="lazy" className={'h-full w-full bg-white object-contain ' + (running ? 'opacity-30' : '')} />}
            {!r.proper && !running && <span className="flex h-full flex-col items-center justify-center gap-2 px-2 text-center text-[12.5px] text-[#8a4b12]"><ImagePlus className="h-6 w-6" strokeWidth={1.4} aria-hidden />{i.photo_ok ? 'Meeting photo kept' : 'Add the proper photo'}</span>}
            {running && <span className="absolute inset-0 grid place-items-center p-2"><Working job={{ label: running.label }} /></span>}
          </button>
          <figcaption className="mt-1.5 text-[12px] text-neutral-500">{r.proper?.from === 'studio' ? 'From the Library' : 'Proper photo'}</figcaption>
        </figure>
      </div>
      <div className="min-w-0">
        <h2 className="font-serif text-[18px] [overflow-wrap:anywhere]">{name}</h2>
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">{FIELDS.map(([k, t]) => <Word key={k} label={t} value={i[k] ?? ''} doubt={!!i.label?.check?.includes(k)} onSave={(v) => onWord(k, v)} />)}</div>
        <Failed b={words} />
        <div className="mt-4 flex flex-wrap gap-2.5">
          <button type="button" disabled={!!running} onClick={onPick} className={r.proper ? QUIET : MAIN}>{r.proper ? 'Change the photo' : 'Choose the photo'}</button>
          {needsPhoto(i) && r.front && <button type="button" disabled={!!running} onClick={onKeep} className={QUIET}>The meeting photo is fine</button>}
        </div>
        <Failed b={busy} />
      </div>
      {children}
    </li>
  );
}
/** Saved when she leaves the box or presses Enter; Escape puts the old word back. */
function Word({ label, value, doubt, onSave }: { label: string; value: string; doubt: boolean; onSave: (v: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [was, setWas] = useState(value);
  // the saved word is in (the ERP may write it a little differently, a style in capitals): show that one
  if (was !== value) { setWas(value); if (sent) { setSent(false); setTyped(null); } }
  return (
    <label className="block min-w-0 text-[12px] text-neutral-500">
      {label}{doubt && <span className="ml-1.5 text-[#8a4b12]">check</span>}
      <input value={typed ?? value} maxLength={label === 'Material' ? 300 : 80} onChange={(e) => { setTyped(e.target.value); setSent(false); }}
        onBlur={() => { if (typed === null || sent) return; if (typed.trim() !== value) { setSent(true); onSave(typed); } else setTyped(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setTyped(null); } }}
        className="mt-0.5 w-full border-b border-neutral-300 bg-transparent py-1.5 text-[14px] text-neutral-900 outline-none focus:border-[#2F4C69]" />
    </label>
  );
}

// ---------------------------------------------------------------- choosing the photo
function Picker({ rug, onClose, onFile, onShot, onUse }: { rug: Rug; onClose: () => void; onFile: (f: File) => void; onShot: (s: StudioShot) => void; onUse: (front: 'meeting' | 'clean') => void }) {
  const file = useRef<HTMLInputElement>(null), i = rug.item;
  const [term, setTerm] = useState(i.style_no ?? '');
  const [q, setQ] = useState(term.trim());
  useEffect(() => { const t = setTimeout(() => setQ(term.trim()), 300); return () => clearTimeout(t); }, [term]);
  const found = useQuery({ queryKey: ['recap-shots', q], queryFn: () => findShots(q), enabled: q.length > 1 });
  const shots = (found.data ?? []).flatMap((d) => shotsOf(d).map((s) => ({ ...s, d }))).slice(0, 24);
  return (
    <Sheet title={`Photo for ${rugName(rug)}`} onClose={onClose}>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" onClick={() => file.current?.click()} className={MAIN}><ImagePlus className="h-4 w-4" aria-hidden />Upload a photo</button>
        {rug.uploaded && i.front_pick !== 'clean' && <button type="button" onClick={() => onUse('clean')} className={QUIET}>Use the uploaded photo</button>}
        {rug.front && i.front_pick !== 'meeting' && <button type="button" onClick={() => onUse('meeting')} className={QUIET}>Go back to the meeting photo</button>}
        <input ref={file} type="file" accept={ACCEPT} hidden data-testid="recap-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
      </div>
      <h3 className="mt-7 flex items-center gap-2 text-[13px] font-semibold"><Images className="h-4 w-4 opacity-70" aria-hidden />Or take one from the Library</h3>
      <label className="mt-2 flex items-center gap-2 border-b border-neutral-300 pb-2 focus-within:border-[#2F4C69]">
        <Search className="h-4 w-4 text-neutral-400" aria-hidden />
        <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Style number, colour or construction" aria-label="Find a Library photo" className="w-full bg-transparent text-sm outline-none" />
      </label>
      <div className="mt-4 min-h-[180px]" aria-live="polite">
        {q.length < 2 ? <p className="text-[13px] text-neutral-500">Type a style number, a colour or a construction.</p>
          : found.isPending ? <p className="text-[13px] text-neutral-500">Looking…</p>
          : found.isError ? <p className="text-[13px] text-red-700" role="alert">{found.error.message} <button type="button" onClick={() => void found.refetch()} className="min-h-[32px] font-semibold underline underline-offset-2">Try again</button></p>
          : !shots.length ? <p className="text-[13px] text-neutral-500">No Library photo for these words. A design added to the Library today can take an hour to show here. You can upload the photo now.</p>
          : <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4">{shots.map((s) => (
              <li key={s.d.design_no + s.photo}>
                <button type="button" data-shot={s.photo} aria-pressed={i.front_pick === 'studio' && i.studio_photo === s.photo} onClick={() => onShot(s)}
                  className="block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69] aria-pressed:ring-2 aria-pressed:ring-[#2F4C69]">
                  <img src={studioUrl(s.photo)} alt="" loading="lazy" decoding="async" className="aspect-square w-full rounded-sm bg-neutral-100 object-contain" />
                  <span className="mt-1.5 block text-[12px] font-semibold [overflow-wrap:anywhere]">{s.style ?? s.d.design_no}</span>
                  {s.colour && <span className="block text-[12px] text-neutral-500">{s.colour}</span>}
                </button>
              </li>))}</ul>}
      </div>
    </Sheet>
  );
}
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), active = useTabActive();
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => { const back = document.activeElement as HTMLElement | null; box.current?.querySelector<HTMLElement>('button')?.focus(); return () => back?.focus?.(); }, []);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); }
      if (e.key !== 'Tab' || !box.current) return;
      const f = [...box.current.querySelectorAll<HTMLElement>('button, input:not([hidden])')].filter((x) => x.offsetParent), a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="flex max-h-[92dvh] w-full max-w-3xl flex-col rounded-t-md bg-white shadow-xl sm:rounded-md">
        <div className="flex items-center justify-between gap-4 border-b border-neutral-200 px-5 py-3">
          <h2 className="min-w-0 truncate font-serif text-[19px]">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded text-neutral-500 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]"><X className="h-5 w-5" /></button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}
