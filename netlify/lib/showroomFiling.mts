import { encode, type FsValue, type Rec } from './fsRest.mts';

/** Which record of the library a showroom photo belongs to, and what is written on it. Pure rules, tested in src/lib/showroomFiling.test.ts. */
export interface FilingRug { id: string; style_no: string | null; product_ref: string | null; colour: string | null; construction: string | null; material: string | null; size: string | null; gsm: string | null }
type Shelf = 'showroom_products' | 'em_products';
export interface Home { where: Shelf; id: string; rec: Rec | null }

const PREFIX = 'https://firebasestorage.googleapis.com/v0/b/easternmillscom.firebasestorage.app/o/';
/** The ERP keeps the address short, as cloud/products-sync does. */
export const compact = (u: string) => (u.startsWith(PREFIX) ? `fb:${u.slice(PREFIX.length)}` : u);
export const expand = (u: string) => (u.startsWith('fb:') ? PREFIX + u.slice(3) : u);
export const slug = (s: string) => (s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
const base = (s: string) => { const p = slug(s).split('-'); return p.length >= 4 ? p.slice(0, 4).join('-') : slug(s); };
const gone = (r: Rec) => !!r.fields.deletedAt && !('nullValue' in r.fields.deletedAt);
const madeFor = (r: Rec, rug: string) => r.fields.showroomRugId?.stringValue === rug;

/**
 * The record the ERP names, when it is there. Else this rug's own record: the style number as its id, or, when another colour
 * has that id, the number with the rug's own ending, so two photos sent at the same moment find the same record.
 */
export async function decideHome(rug: FilingRug, read: (p: string) => Promise<Rec | null>): Promise<Home> {
  if (rug.product_ref) {
    for (const where of ['showroom_products', 'em_products'] as const) {
      const rec = await read(`${where}/${rug.product_ref}`);
      if (rec && !gone(rec)) return { where, id: rug.product_ref, rec };
    }
  }
  const plain = slug(rug.style_no || '');
  if (!plain) throw new Error('no style number');
  const first = await read(`showroom_products/${plain}`);
  if (!first || (madeFor(first, rug.id) && !gone(first))) return { where: 'showroom_products', id: plain, rec: first };
  const own = `${plain}--${rug.id.slice(0, 8)}`;
  return { where: 'showroom_products', id: own, rec: await read(`showroom_products/${own}`) };
}

/** The same fields as "Add product" of EM Studio writes. */
export function newRecord(rug: FilingRug, url: string, by: string): Record<string, FsValue> {
  const style = (rug.style_no || '').trim(), now = new Date();
  const f: Record<string, unknown> = { styleNumber: style, baseStyleNumber: base(style), displayName: style, firebaseUrl: url, additionalImages: [], category: 'Area Rug',
    source: 'studio-portal', showroomRugId: rug.id, createdAt: now, updatedAt: now, updatedBy: by };
  for (const [k, v] of [['construction', rug.construction], ['materials', rug.material], ['color', rug.colour], ['size', rug.size], ['gsm', rug.gsm]] as const) if (v?.trim()) f[k] = v.trim();
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, encode(v)]));
}

const objectOf = (u: unknown) => (typeof u === 'string' ? u.replace(/[?#].*$/, '') : '');
/** The fields that change when the photo joins the record; null when it is there already. Every photo that is there stays, in its order. */
export function joined(where: Shelf, now: Record<string, unknown>, raw: Record<string, FsValue>, url: string, by: string): Record<string, FsValue> | null {
  const stamp = { updatedAt: encode(new Date()), updatedBy: encode(by) }, me = objectOf(url);
  if (where === 'em_products') {
    const had = raw.photos?.arrayValue?.values || [];
    if (had.some((p) => objectOf(p.mapValue?.fields?.url?.stringValue) === me)) return null;
    return { photos: { arrayValue: { values: [...had, encode({ url })] } }, ...stamp };
  }
  const hero = String(now.firebaseUrl || now.imageUrl || ''), key = Array.isArray(now.additionalImages) || !Array.isArray(now.additionalImageUrls) ? 'additionalImages' : 'additionalImageUrls';
  const more = raw[key]?.arrayValue?.values || [];
  if (objectOf(hero) === me || more.some((v) => objectOf(v.stringValue) === me)) return null;
  if (!hero) return { firebaseUrl: encode(url), ...stamp };
  return { [key]: { arrayValue: { values: [...more, encode(url)] } }, ...stamp };
}
