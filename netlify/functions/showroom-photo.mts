import { erpCaller, ErpRefusal, forErp, isUuid, type ErpCaller } from '../lib/erpUser.mts';
import { decode, putFile, readDoc, writeDoc, type FsValue } from '../lib/fsRest.mts';
import { decideHome, joined, newRecord, compact, expand } from '../lib/showroomFiling.mts';

/**
 * A photo taken of a showroom rug, on the phone or in the ERP, goes into the product library.
 *
 * POST /api/showroom-photo?photo=<id>   body: the JPEG or PNG. Header: the ERP's session (erpUser.mts).
 * POST with no body: file again the saved photos of that rug, after a style number was typed.
 *
 * The ERP's database knows the rug and the photo (showroom_photo_place) and is told the outcome (showroom_photo_saved).
 * Every step can be sent twice: the file has the photo's own name, a photo already on the record is not added again, and a
 * record that somebody changes at the same moment is read again and never overwritten. A photo is only ever ADDED to a record:
 * it becomes the main one only where there was none. The label photo and a rug without a style number stay out of the library.
 */
interface Place {
  photo: { id: string; kind: 'front' | 'back' | 'close' | 'label'; url: string | null; saved: boolean; library: boolean; removed: boolean };
  rug: { id: string; style_no: string | null; design_key: string | null; product_ref: string | null; colour: string | null; construction: string | null; material: string | null; size: string | null; gsm: string | null };
  waiting: string[]; by: string | null;
}
const MAX = 15 * 1024 * 1024;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const typeOf = (b: Uint8Array): string | null => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e ? 'image/png' : null);

/** Adds the photo to its record of the library; answers the record's id. */
async function intoLibrary(p: Place, url: string): Promise<string> {
  const { rug, photo } = p, by = p.by || 'Showroom photos';
  for (let turn = 0; turn < 8; turn++) {
    const home = await decideHome(rug, readDoc);
    if (!home.rec) {
      if (await writeDoc(`${home.where}/${home.id}`, newRecord(rug, url, by), 'new')) return home.id;
      continue;                                                                  // made a moment ago by the photo before this one: read it
    }
    const now = Object.fromEntries(Object.entries(home.rec.fields).map(([k, v]) => [k, decode(v)]));
    const fields = joined(home.where, now, home.rec.fields, url, by);
    if (!fields || await writeDoc(`${home.where}/${home.id}`, fields as Record<string, FsValue>, home.rec.updateTime)) return home.id;
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 200 * (turn + 1)));
  }
  throw new Error(`record of ${photo.id} is busy`);
}

async function file(erp: ErpCaller, id: string, body: Uint8Array | null): Promise<unknown> {
  const p = await erp.rpc<Place>('showroom_photo_place', { p_photo_id: id });
  if (p.photo.removed) return { gone: true };
  const saved = (x: Record<string, unknown>) => erp.rpc('showroom_photo_saved', { p_photo_id: id, p: x });
  let url = p.photo.url ? expand(p.photo.url) : null, row: unknown = null;
  if (!p.photo.saved || !url) {
    if (!body) throw new ErpRefusal(400, 'The photo did not arrive. Send it again.');
    const type = typeOf(body);
    if (!type) throw new ErpRefusal(400, 'This is not a photo that can be used. Take it again.');
    url = await putFile(`showroom/${p.rug.id}/${id}.${type === 'image/png' ? 'png' : 'jpg'}`, body, type);
    row = await saved({ url: compact(url) });
  }
  if (p.photo.kind !== 'label' && !p.photo.library && p.rug.design_key) row = await saved({ product_ref: await intoLibrary(p, url), library: true });
  // photos of this rug that waited for the style number
  if (p.rug.design_key) for (const other of p.waiting) if (other !== id) row = await file(erp, other, null).then((r) => (r as { row?: unknown }).row ?? row);
  return { row: row ?? (await saved({})) };
}

export default forErp(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const erp = erpCaller(req), id = new URL(req.url).searchParams.get('photo');
    if (!erp) return json({ error: 'Sign in again.' }, 401);
    if (!isUuid(id)) return json({ error: 'The photo could not be read.' }, 400);
    if (Number(req.headers.get('content-length') || 0) > MAX) return json({ error: 'This photo is too large.' }, 413);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX) return json({ error: 'This photo is too large.' }, 413);
    return json(await file(erp, id, bytes.length ? bytes : null));
  } catch (e) {
    if (e instanceof ErpRefusal) return json({ error: e.message }, e.status);
    console.error('showroom-photo', e);
    return json({ error: 'The photo is not saved yet. It is sent again by itself.' }, 503);
  }
});
