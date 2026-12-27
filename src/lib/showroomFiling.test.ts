import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '../../netlify/functions/showroom-photo.mts';
import { decode, type FsValue } from '../../netlify/lib/fsRest.mts';

// A small stand-in for the ERP's database, Firestore and Storage: the function is the real one.
const CO = '01a1cd3e-a827-7753-afad-8a1184a35830', RUG = '11111111-2222-4333-8444-555555555555';
const P = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 4, 5]);
let docs: Record<string, { fields: Record<string, FsValue>; updateTime: string }>, files: Record<string, { size: string; downloadTokens: string }>, tick: number;
let rug: Record<string, unknown>, photos: Record<string, { kind: string; url: string | null; saved: boolean; library: boolean; removed: boolean }>, allowed: boolean, between: null | (() => void);
const S = (s: string): FsValue => ({ stringValue: s });
const L = (...s: string[]): FsValue => ({ arrayValue: { values: s.map(S) } });
const plain = (id: string) => Object.fromEntries(Object.entries(docs[id]?.fields || {}).map(([k, v]) => [k, decode(v)])) as Record<string, any>;
const answer = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

beforeEach(() => {
  docs = {}; files = {}; tick = 0; allowed = true; between = null;
  rug = { id: RUG, style_no: 'EM-26-MA-98765', design_key: '26-MA-98765', product_ref: 'EM-26-MA-98765--2', colour: 'Teal', construction: 'Handloom', material: 'Wool', size: '2x3 Ft', gsm: null };
  photos = {};
  vi.stubGlobal('fetch', async (u: string, o: any = {}) => {
    const url = new URL(u), body = typeof o.body === 'string' ? JSON.parse(o.body) : o.body;
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      if (!allowed) return answer({ code: '42501', message: 'not_allowed|Your login does not open the photo studio' }, 403);
      const p = photos[body.p_photo_id];
      if (!p) return answer({ code: 'P0002', message: 'not_found|This photo is not on the list yet' }, 404);
      if (url.pathname.endsWith('place')) return answer({ photo: { id: body.p_photo_id, ...p }, rug, by: 'Nahid',
        waiting: Object.entries(photos).filter(([, x]) => x.saved && !x.library && x.kind !== 'label').map(([k]) => k) });
      if (body.p.url) p.url = body.p.url;
      p.saved = true; if (body.p.library) p.library = true; if (body.p.product_ref) rug.product_ref = body.p.product_ref;
      return answer({ id: RUG, done: p.library && p.kind === 'front' });
    }
    if (url.host === 'firebasestorage.googleapis.com') {
      if (o.method === 'POST') { const n = url.searchParams.get('name')!; files[n] = { size: String(body.length), downloadTokens: `t${++tick}` }; return answer(files[n]); }
      const f = files[decodeURIComponent(url.pathname.split('/o/')[1])]; return f ? answer(f) : answer({}, 404);
    }
    if (url.pathname.endsWith(':commit')) {
      const w = body.writes[0], id = w.update.name.split('/documents/')[1];
      if (between) { const b = between; between = null; b(); }
      if (w.currentDocument.exists === false ? docs[id] : docs[id]?.updateTime !== w.currentDocument.updateTime) return answer({ error: { status: docs[id] ? 'FAILED_PRECONDITION' : 'NOT_FOUND' } }, 400);
      docs[id] = { fields: { ...docs[id]?.fields, ...w.update.fields }, updateTime: `v${++tick}` };
      return answer({});
    }
    const d = docs[decodeURIComponent(url.pathname.split('/documents/')[1])]; return d ? answer(d) : answer({}, 404);
  });
});
afterEach(() => vi.unstubAllGlobals());

const send = async (id: string, bytes: Uint8Array | null = JPG, headers: Record<string, string> = {}) => {
  const r = await handler(new Request(`https://studio.easternmills.com/api/showroom-photo?photo=${id}`, { method: 'POST', body: bytes as BodyInit | null, headers: { authorization: 'Bearer aa.eyJzdWIiOiJ4In0.cc', apikey: 'sb_publishable_1234567890', 'x-erp-company': CO, ...headers } }));
  return { status: r.status, body: await r.json() };
};
const taken = (kind: string) => ({ kind, url: null, saved: false, library: false, removed: false });

describe('a showroom photo into the library', () => {
  it('joins the record the ERP names: every photo there stays, in its order, and the main one is not changed', async () => {
    docs['showroom_products/EM-26-MA-98765--2'] = { fields: { firebaseUrl: S('https://x/main.jpg'), additionalImages: L('https://x/2.jpg', 'https://x/3.jpg'), heroPinned: { booleanValue: true } }, updateTime: 'v0' };
    photos[P(1)] = taken('front');
    const r = await send(P(1));
    expect(r).toMatchObject({ status: 200, body: { row: { done: true } } });
    const d = plain('showroom_products/EM-26-MA-98765--2');
    expect(d.firebaseUrl).toBe('https://x/main.jpg');
    expect(d.additionalImages.slice(0, 2)).toEqual(['https://x/2.jpg', 'https://x/3.jpg']);
    expect(d.additionalImages[2]).toContain(`showroom%2F${RUG}%2F${P(1)}.jpg?alt=media&token=`);
    expect(d.heroPinned).toBe(true);
    expect(photos[P(1)].url).toMatch(/^fb:showroom%2F/);
  });
  it('sent twice is there once', async () => {
    docs['showroom_products/EM-26-MA-98765--2'] = { fields: { firebaseUrl: S('https://x/main.jpg'), additionalImages: L() }, updateTime: 'v0' };
    photos[P(1)] = taken('front'); await send(P(1));
    photos[P(1)] = taken('front');                              // the answer was lost: the ERP knows nothing yet
    await send(P(1)); await send(P(1));
    expect(plain('showroom_products/EM-26-MA-98765--2').additionalImages).toHaveLength(1);
  });
  it('a change made at the same moment in the library is kept', async () => {
    const id = 'showroom_products/EM-26-MA-98765--2';
    docs[id] = { fields: { firebaseUrl: S('https://x/main.jpg'), additionalImages: L('https://x/2.jpg') }, updateTime: 'v0' };
    between = () => { docs[id] = { fields: { ...docs[id].fields, additionalImages: L('https://x/2.jpg', 'https://x/nahid.jpg') }, updateTime: 'v9' }; };
    photos[P(1)] = taken('back'); await send(P(1));
    expect(plain(id).additionalImages).toHaveLength(3);
    expect(plain(id).additionalImages[1]).toBe('https://x/nahid.jpg');
  });
  it('a record with no photo gets it as the main one', async () => {
    docs['showroom_products/EM-26-MA-98765--2'] = { fields: { firebaseUrl: S('') }, updateTime: 'v0' };
    photos[P(1)] = taken('front'); await send(P(1));
    expect(plain('showroom_products/EM-26-MA-98765--2').firebaseUrl).toContain(P(1));
  });
  it('an archive record keeps its photos with their sizes', async () => {
    docs['em_products/abc'] = { fields: { photos: { arrayValue: { values: [{ mapValue: { fields: { url: S('https://x/a.jpg'), w: { integerValue: '10' } } } }] } } }, updateTime: 'v0' };
    rug.product_ref = 'abc'; photos[P(1)] = taken('front'); await send(P(1));
    expect(plain('em_products/abc').photos[0]).toEqual({ url: 'https://x/a.jpg', w: 10 });
    expect(plain('em_products/abc').photos).toHaveLength(2);
  });
  it('a new colour gets one record of its own, also when two photos arrive together', async () => {
    docs['showroom_products/EM-26-MA-98765'] = { fields: { firebaseUrl: S('https://x/ivory.jpg'), color: S('Ivory') }, updateTime: 'v0' };
    rug.product_ref = null; photos[P(1)] = taken('front'); photos[P(2)] = taken('back');
    await Promise.all([send(P(1)), send(P(2))]);
    expect(Object.keys(docs).filter((k) => k.startsWith('showroom_products/'))).toHaveLength(2);
    const d = plain(`showroom_products/EM-26-MA-98765--${RUG.slice(0, 8)}`);
    expect(d).toMatchObject({ styleNumber: 'EM-26-MA-98765', baseStyleNumber: 'EM-26-MA-98765', color: 'Teal', construction: 'Handloom', source: 'studio-portal' });
    expect([d.firebaseUrl, ...d.additionalImages]).toHaveLength(2);
    expect(plain('showroom_products/EM-26-MA-98765').firebaseUrl).toBe('https://x/ivory.jpg');
  });
  it('without a style number it is kept, and joins with the others once the number is typed', async () => {
    Object.assign(rug, { style_no: null, design_key: null, product_ref: null });
    photos[P(1)] = taken('front'); photos[P(2)] = taken('back');
    await send(P(1)); await send(P(2));
    expect(docs).toEqual({}); expect(Object.keys(files)).toHaveLength(2);
    Object.assign(rug, { style_no: 'EM-20-XX-5', design_key: '20-XX-5' });
    expect((await send(P(1), null)).status).toBe(200);
    const d = plain('showroom_products/EM-20-XX-5');
    expect(d.firebaseUrl).toContain(P(1)); expect(d.additionalImages).toHaveLength(1);
    expect(photos[P(2)].library).toBe(true);
  });
  it('the label photo never goes into the library', async () => {
    photos[P(1)] = taken('label'); await send(P(1));
    expect(docs).toEqual({}); expect(photos[P(1)]).toMatchObject({ saved: true, library: false });
  });
  it('a deleted record is not written on', async () => {
    docs['showroom_products/EM-26-MA-98765--2'] = { fields: { deletedAt: { timestampValue: '2026-01-01T00:00:00Z' } }, updateTime: 'v0' };
    photos[P(1)] = taken('front'); await send(P(1));
    expect(Object.keys(plain('showroom_products/EM-26-MA-98765--2'))).toEqual(['deletedAt']);
    expect(plain('showroom_products/EM-26-MA-98765').firebaseUrl).toContain(P(1));
  });
  it('refuses a login without the studio, no session, and a file that is no photo', async () => {
    photos[P(1)] = taken('front');
    expect((await send(P(1), new Uint8Array([60, 104, 116, 109]))).status).toBe(400);
    expect((await send(P(1), JPG, { apikey: '' })).status).toBe(401);
    allowed = false; expect((await send(P(1))).status).toBe(403);
    expect(files).toEqual({});
  });
});
