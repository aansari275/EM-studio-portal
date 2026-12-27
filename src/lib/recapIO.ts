import { currentUser } from './auth';
import { normaliseImage } from './imageIntake';
import { fitSize } from './canvasImage';
import { sameId, steady, studioUrl, type RecapDoc, type RecapRow, type RugChange, type StudioDesign, type StudioShot } from './recap';

/** The ERP's function for this page. Its address is public; the studio user's sign in (Google on the studio's site, the ERP's own inside the ERP) is what opens it. */
const ENDPOINT = import.meta.env.VITE_RECAP_ENDPOINT || 'https://usljdfswxnovlhzmwbvx.supabase.co/functions/v1/recap-studio';

export class RecapError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function call<T>(body: FormData | Record<string, unknown>, ms = 30_000): Promise<T> {
  const u = currentUser();
  if (!u) throw new RecapError(401, 'Sign in again.');
  const form = body instanceof FormData;
  for (let again = false; ; again = true) {
    let res: Response;
    try {
      const token = await u.getIdToken(again);
      res = await fetch(ENDPOINT, {
        method: 'POST', signal: AbortSignal.timeout(ms), body: form ? body : JSON.stringify(body),
        headers: { Authorization: `Bearer ${token}`, ...(form ? {} : { 'Content-Type': 'application/json' }) },
      });
    } catch {
      throw new RecapError(0, 'No answer. Check the internet and try again.');
    }
    if (res.ok) return (await res.json()) as T;
    if (res.status === 401 && !again) continue; // the sign in ran out while the page was open: one fresh one
    const e = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new RecapError(res.status, e?.error || 'This did not go through. Try again in a moment.');
  }
}

/** May this login open the recaps? Unknown (no internet) counts as no for now; it is asked again on the next visit. */
export async function mayOpenRecaps(): Promise<boolean> {
  try { return (await call<{ ok?: boolean }>({ do: 'who' }, 15_000)).ok === true; } catch (e) {
    if (e instanceof RecapError && (e.status === 403 || e.status === 401)) return false;
    throw e;
  }
}
const held = new Map<string, { url: string; thumb: string; at: number }>();
// the recap as the ERP last answered it: a change of a list (the changes of a rug) is made on this, never on what a screen still shows
const latest = new Map<string, RecapDoc>();
const kept = (d: RecapDoc) => { const s = steady(d, held, Date.now()); latest.set(s.recap.id, s); return s; };

export const listRecaps = async (q: string): Promise<RecapRow[]> => (await call<{ rows: RecapRow[] }>({ do: 'list', q })).rows;
export const getRecap = async (id: string): Promise<RecapDoc> => kept(await call<RecapDoc>({ do: 'get', id }));
export const findShots = (q: string): Promise<StudioDesign[]> => call<StudioDesign[]>({ do: 'find', q });

// Saves of this page go one after another: every answer is the whole recap, so an older one never lands on a newer one.
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(fn: () => Promise<T>): Promise<T> {
  const p = line.then(fn, fn);
  line = p.catch(() => undefined);
  return p;
}
export type Changes = { recap?: { photos_done: boolean }; items?: Record<string, unknown>[] };
export const saveRecap = (id: string, changes: Changes): Promise<RecapDoc> => inLine(async () => kept(await call<RecapDoc>({ do: 'save', id, changes })));

/** The changes of one rug, edited: read, changed and saved in one turn, so two quick edits never undo each other. */
export const editChanges = (id: string, itemId: string, edit: (now: RugChange[]) => RugChange[]): Promise<RecapDoc> =>
  inLine(async () => kept(await call<RecapDoc>({ do: 'save', id, changes: { items: [{ id: itemId, changes: edit(changesNow(id, itemId)) }] } })));
const changesNow = (id: string, itemId: string): RugChange[] => latest.get(id)?.items.find((i) => i.id === itemId)?.changes ?? [];

type Ready = { view: Blob; thumb: Blob; w: number; h: number };
async function jpeg(img: ImageBitmap, side: number, quality: number): Promise<{ blob: Blob; w: number; h: number }> {
  const [w, h] = fitSize(img.width, img.height, side);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  if (!x) throw new Error('This browser cannot prepare the photo.');
  x.fillStyle = '#fff'; // a cutout has no background: white, as on the slides
  x.fillRect(0, 0, w, h);
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', quality));
  if (!blob) throw new Error('The photo could not be prepared.');
  return { blob, w, h };
}
/** A good copy (2000 px) and a small one for the tiles, the sizes the ERP keeps. */
async function ready(photo: Blob): Promise<Ready> {
  const img = await createImageBitmap(photo);
  try {
    const view = await jpeg(img, 2000, 0.85), small = await jpeg(img, 480, 0.75);
    return { view: view.blob, thumb: small.blob, w: view.w, h: view.h };
  } finally { img.close(); }
}
function form(recapId: string, itemId: string, photoId: string, r: Ready, more: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries({ id: recapId, item_id: itemId, photo_id: photoId, w: String(r.w), h: String(r.h), ...more })) f.set(k, v);
  f.set('view', r.view, 'view.jpg');
  f.set('thumb', r.thumb, 'thumb.jpg');
  return f;
}

/** Puts an uploaded photo on a rug. `photoId` stays the same on a second try, so a photo is never stored twice. */
export async function putPhoto(recapId: string, itemId: string, photoId: string, file: File, onStep: (s: string) => void): Promise<RecapDoc> {
  onStep('Opening');
  const r = await ready(await normaliseImage(file));
  onStep('Uploading');
  return inLine(async () => kept(await call<RecapDoc>(form(recapId, itemId, photoId, r, { kind: 'clean' }), 90_000)));
}
/** Uploads the picture beside a change. */
export async function putChangePhoto(recapId: string, itemId: string, photoId: string, file: File, edit: (now: RugChange[]) => RugChange[], onStep: (s: string) => void): Promise<RecapDoc> {
  onStep('Opening');
  const r = await ready(await normaliseImage(file));
  onStep('Uploading');
  return inLine(async () => kept(await call<RecapDoc>(form(recapId, itemId, photoId, r, { kind: 'change', changes: JSON.stringify(edit(changesNow(recapId, itemId))) }), 90_000)));
}
/** Puts a Library photo on a rug, with the recap's own copy of it. When the copy cannot be made the choice is saved alone and the ERP makes its copy later. */
export async function putStudioPhoto(recapId: string, itemId: string, s: StudioShot, onStep: (s: string) => void): Promise<RecapDoc> {
  onStep('Fetching the photo');
  let r: Ready | null = null;
  try {
    const res = await fetch(studioUrl(s.photo), { signal: AbortSignal.timeout(45_000) });
    if (res.ok) r = await ready(await res.blob());
  } catch { /* the choice still counts */ }
  onStep('Saving');
  if (!r) return saveRecap(recapId, { items: [{ id: itemId, front_pick: 'studio', studio_photo: s.photo, studio_colour: s.colour }] });
  const f = form(recapId, itemId, sameId(itemId + s.photo), r, { kind: 'studio', studio_photo: s.photo, studio_colour: s.colour || '' });
  return inLine(async () => kept(await call<RecapDoc>(f, 90_000)));
}
