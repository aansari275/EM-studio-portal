/**
 * Meeting recaps of the EMPL ERP, inside EM Studio (owner, 22 Dec 2026: "Nahid has her studio login so just add it in
 * there"). The recaps live in the ERP's own database, not in Firestore. This page never holds an ERP key: each request
 * carries the studio user's own Google sign in to the ERP's function `recap-studio`, which checks it with Google and
 * against the ERP's own list of who may open the recaps (Setup > Settings there, "Meeting recap photos in EM Studio").
 * Every note of the meeting comes here (owner, 23 Dec 2026: "Whatever notes I take also gets passed on to Nahid"), and the
 * quote price that is typed here. No costing, approximate price or buyer link is ever sent here.
 *
 * Pure part first (tested in recap.test.ts), then the calls.
 */
export type Stroke = { c: string; w: number; p: number[] };
/** A drawing: lines, x and y in widths of the sheet, r = height / width. */
export type Ink = { r: number; s: Stroke[] };
export type ChangeKind = 'colour' | 'colourway' | 'from' | 'other';
/** What the buyer asked to change, written for the buyer. */
export type RugChange = { id: string; what: ChangeKind; name?: string | null; text?: string | null; style?: string | null; photo?: string | null; studio?: string | null };
export type RecapPhoto = {
  id: string; item_id: string | null; kind: 'front' | 'back' | 'extra' | 'design' | 'colour' | 'clean' | 'studio' | 'note' | 'change';
  ink?: Ink | null;
  w: number | null; h: number | null; caption: string | null; position: number; url?: string | null; thumb?: string | null;
};
export type RecapItem = {
  id: string; position: number; style_no: string | null; construction: string | null; material: string | null; colour: string | null; size: string | null;
  label: { check?: string[]; [k: string]: unknown } | null;
  front_pick: 'meeting' | 'studio' | 'clean'; studio_photo: string | null; studio_colour: string | null; photo_ok: boolean;
  note_private?: string | null; note_buyer?: string | null; notes_in?: boolean; changes?: RugChange[]; quote_usd?: number | string | null; quote_unit?: 'sqm' | 'sqft'; quote_by?: string | null;
};
export type RecapHead = { id: string; buyer: string | null; place: 'showroom' | 'abroad'; city: string | null; meeting_date: string; photos_done_at: string | null; note_private?: string | null; note_buyer?: string | null; show_quotes?: boolean | null };
export type RecapDoc = { recap: RecapHead; items: RecapItem[]; photos: RecapPhoto[] };
export type RecapRow = RecapHead & { items: number; todo: number; notes?: number; photos: number; covers: string[] };
export type StudioDesign = {
  design_no: string | null; construction: string | null; images: string[]; hero?: string | null;
  colourways: { style?: string; colour?: string; img?: number; hero?: string }[];
};
export type StudioShot = { photo: string; colour: string | null; style: string | null };
export type Field = 'style_no' | 'colour' | 'material' | 'size';

export type Rug = { item: RecapItem; n: number; front: RecapPhoto | null; back: RecapPhoto | null; proper: { src: string; big: string; from: 'studio' | 'upload' } | null; uploaded: RecapPhoto | null; refs: RecapPhoto[]; drawn: RecapPhoto[]; pages: RecapPhoto[] };

const FB = 'https://firebasestorage.googleapis.com/v0/b/easternmillscom.firebasestorage.app/o/';
/** The ERP stores a studio photo short: "fb:" stands for this bucket's address. */
export const studioUrl = (src: string): string => (src.startsWith('fb:') ? FB + src.slice(3) : src);

export function rugsOf(doc: RecapDoc): Rug[] {
  return doc.items.map((item, i) => {
    const mine = doc.photos.filter((p) => p.item_id === item.id);
    const last = (k: RecapPhoto['kind']) => mine.filter((p) => p.kind === k).at(-1) ?? null;
    const uploaded = last('clean');
    const copy = item.studio_photo ? mine.find((p) => p.kind === 'studio' && p.caption === item.studio_photo) : undefined;
    let proper: Rug['proper'] = null;
    if (item.front_pick === 'clean' && uploaded?.url) proper = { src: uploaded.thumb || uploaded.url, big: uploaded.url, from: 'upload' };
    if (item.front_pick === 'studio' && item.studio_photo) {
      const u = studioUrl(item.studio_photo);
      proper = { src: copy?.thumb || copy?.url || u, big: copy?.url || u, from: 'studio' };
    }
    return { item, n: i + 1, front: mine.find((p) => p.kind === 'front') ?? mine.find((p) => p.kind === 'extra') ?? null, back: mine.find((p) => p.kind === 'back') ?? null, proper, uploaded,
      refs: mine.filter((p) => p.kind === 'design' || p.kind === 'colour'), drawn: mine.filter((p) => !['note', 'design', 'colour'].includes(p.kind) && !!p.ink?.s?.length), pages: mine.filter((p) => p.kind === 'note' && !!p.ink?.s?.length) };
  });
}
export const needsPhoto = (i: RecapItem): boolean => i.front_pick === 'meeting' && !i.photo_ok;
/** Did he note anything on this rug: words, handwriting, a drawing on a photo, a design or colour reference. */
export const hasNotes = (r: Rug): boolean => !!(r.item.note_private?.trim() || r.item.note_buyer?.trim() || r.refs.length || r.drawn.length || r.pages.length);
export const needsNotes = (r: Rug): boolean => hasNotes(r) && !r.item.notes_in;
export const CHANGE_WORDS: Record<ChangeKind, string> = { colour: 'Colour change', colourway: 'Colourway', from: 'Colour from another design', other: 'Other change' };
/** A typed price: a number, null when emptied, 'bad' when it is no price. */
export function readPrice(typed: string): number | null | 'bad' {
  const t = typed.replace(/[$,\s]|us/gi, '');
  if (!t) return null;
  return /^\d{1,5}(\.\d{1,2})?$/.test(t) && Number(t) > 0 ? Number(t) : 'bad';
}
/** One stroke as a filled shape, thin where the pencil was light. Same as strokePath in the ERP (web/src/lib/recap/ink.ts), so both draw it alike. */
export function strokePath(s: Stroke, W: number): string {
  const n = s.p.length / 3, at = (i: number) => [s.p[i * 3] * W, s.p[i * 3 + 1] * W] as const, half = (i: number) => Math.max(0.35, (s.w * W * (0.35 + 1.0 * s.p[i * 3 + 2])) / 2);
  const f = (v: number) => v.toFixed(2);
  if (n === 0) return '';
  if (n === 1) { const [x, y] = at(0), r = half(0) * 1.2; return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`; }
  const L: string[] = [], R: string[] = [];
  let hw = half(0);
  for (let i = 0; i < n; i++) {
    const [x, y] = at(i), a = at(Math.max(0, i - 1)), b = at(Math.min(n - 1, i + 1));
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    hw = hw * 0.6 + half(i) * 0.4;
    L.push(`${f(x - dy * hw)} ${f(y + dx * hw)}`); R.push(`${f(x + dy * hw)} ${f(y - dx * hw)}`);
  }
  const smooth = (p: string[]) => p.slice(1).map((q, i) => { const [x0, y0] = p[i].split(' ').map(Number), [x1, y1] = q.split(' ').map(Number); return `Q${p[i]} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)}`; }).join('') + `L${p[p.length - 1]}`;
  const back = R.reverse(), r0 = f(half(0)), r1 = f(hw);
  return `M${L[0]}${smooth(L)}A${r1} ${r1} 0 0 0 ${back[0]}${smooth(back)}A${r0} ${r0} 0 0 0 ${L[0]}Z`;
}
export const rugName = (r: Rug): string => r.item.style_no || `Rug ${r.n}`;
export const placeWords = (r: Pick<RecapHead, 'place' | 'city'>): string => (r.place === 'abroad' ? r.city || 'Abroad' : 'Showroom');
export const dayWords = (d: string): string => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
export function todoWords(r: Pick<RecapRow, 'items' | 'todo' | 'photos_done_at' | 'notes'>): string {
  if (!r.items) return 'No rugs yet';
  if (r.notes) return `${r.notes} ${r.notes === 1 ? 'rug' : 'rugs'} with notes${r.todo && !r.photos_done_at ? `, ${r.todo} to photograph` : ''}`;
  if (r.photos_done_at) return 'Photos done';
  return r.todo ? `${r.todo} of ${r.items} ${r.items === 1 ? 'rug' : 'rugs'} to do` : 'All photos in';
}
/** One picture for each colourway of a design. */
export function shotsOf(d: StudioDesign): StudioShot[] {
  const out = d.colourways.map((c) => ({ photo: c.hero ?? (c.img === undefined ? undefined : d.images[c.img]) ?? '', colour: c.colour ?? null, style: c.style ?? null })).filter((x) => x.photo);
  const first = d.hero ?? d.images[0];
  return out.length || !first ? out : [{ photo: first, colour: null, style: d.design_no }];
}
/** What a corrected word sends: the word, and that a person checked it. */
export function fieldChange(i: RecapItem, k: Field, value: string): Record<string, unknown> {
  const label: Record<string, unknown> = { ...i.label, by: 'hand', check: (i.label?.check ?? []).filter((c) => c !== k) };
  if (k === 'style_no') { delete label.match; delete label.suggest; }
  return { id: i.id, [k]: value.trim(), label };
}
/** The same words always give the same id, so the ERP's own copy of a studio photo and this one are one photo, not two. Same as sameId in the ERP (web/src/lib/recap/model.ts). */
export function sameId(words: string): string {
  let a = 1779033703, b = 3144134277, c = 1013904242, d = 2773480762;
  for (let i = 0; i < words.length; i++) {
    const k = words.charCodeAt(i);
    a = b ^ Math.imul(a ^ k, 597399067); b = c ^ Math.imul(b ^ k, 2869860233); c = d ^ Math.imul(c ^ k, 951274213); d = a ^ Math.imul(d ^ k, 2716044179);
  }
  a = Math.imul(c ^ (a >>> 18), 597399067); b = Math.imul(d ^ (b >>> 22), 2869860233); c = Math.imul(a ^ (c >>> 17), 951274213); d = Math.imul(b ^ (d >>> 19), 2716044179);
  const h = [a ^ b ^ c ^ d, b ^ a, c ^ a, d ^ a].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
}
/**
 * Every answer signs the photo addresses anew. Keeping the first address of a photo for a few hours (they work for six)
 * stops the pictures from loading again after each save.
 */
export function steady(doc: RecapDoc, held: Map<string, { url: string; thumb: string; at: number }>, now: number): RecapDoc {
  return { ...doc, photos: doc.photos.map((p) => {
    if (!p.url) return p;
    const had = held.get(p.id);
    if (had && now - had.at < 5 * 3600_000) return { ...p, url: had.url, thumb: had.thumb };
    held.set(p.id, { url: p.url, thumb: p.thumb || p.url, at: now });
    return p;
  }) };
}
