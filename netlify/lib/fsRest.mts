/** Firestore and Storage of project easternmillscom over REST, as the studio's other functions use them. */
const PROJECT = 'easternmillscom';
export const BUCKET = 'easternmillscom.firebasestorage.app';
const KEY = () => process.env.VITE_FIREBASE_API_KEY || 'AIzaSyBSnzCBh-nhQs2nNuPpV_xpRp29FyUyHuc';
const FS_HOST = () => process.env.TEST_FIRESTORE || 'https://firestore.googleapis.com';
const ST_HOST = () => process.env.TEST_STORAGE || 'https://firebasestorage.googleapis.com';
const DOCS = `projects/${PROJECT}/databases/(default)/documents`;

export type FsValue = { stringValue?: string; integerValue?: string; doubleValue?: number; booleanValue?: boolean; nullValue?: null;
  timestampValue?: string; arrayValue?: { values?: FsValue[] }; mapValue?: { fields?: Record<string, FsValue> } };
export function decode(v: FsValue | undefined): unknown {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decode);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue?.fields || {}).map(([k, x]) => [k, decode(x)]));
  return null;
}
export function encode(x: unknown): FsValue {
  if (x === null || x === undefined) return { nullValue: null };
  if (x instanceof Date) return { timestampValue: x.toISOString() };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(encode) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(x as object).map(([k, v]) => [k, encode(v)])) } };
}

export interface Rec { fields: Record<string, FsValue>; updateTime: string }
const path = (p: string) => p.split('/').map(encodeURIComponent).join('/');
export async function readDoc(p: string): Promise<Rec | null> {
  const r = await fetch(`${FS_HOST()}/v1/${DOCS}/${path(p)}?key=${KEY()}`, { signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`read ${p} ${r.status}`);
  const d = (await r.json()) as { fields?: Record<string, FsValue>; updateTime: string };
  return { fields: d.fields || {}, updateTime: d.updateTime };
}
/** Writes the named fields only, and only while the record is as it was read (updateTime), or not there yet ('new'). False = somebody was faster. */
export async function writeDoc(p: string, fields: Record<string, FsValue>, when: string): Promise<boolean> {
  const r = await fetch(`${FS_HOST()}/v1/${DOCS}:commit?key=${KEY()}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ writes: [{ update: { name: `${DOCS}/${p}`, fields }, updateMask: { fieldPaths: Object.keys(fields).map((k) => `\`${k}\``) },
      currentDocument: when === 'new' ? { exists: false } : { updateTime: when } }] }),
  });
  if (r.ok) return true;
  const e = (await r.json().catch(() => ({}))) as { error?: { status?: string } };
  if (['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'ABORTED', 'NOT_FOUND'].includes(e.error?.status || '')) return false;
  throw new Error(`write ${p} ${r.status} ${e.error?.status || ''}`);
}

const objectUrl = (name: string) => `${ST_HOST()}/v0/b/${BUCKET}/o/${encodeURIComponent(name)}`;
/** The address everybody uses, whatever host this test or live run talks to. */
const publicUrl = (name: string, token: string) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(name)}?alt=media${token ? `&token=${token}` : ''}`;
const tokenOf = (d: { downloadTokens?: string }) => (d.downloadTokens || '').split(',')[0];
/** Puts a file; one already there with the same length stays as it is, so a request sent twice gives the same address. */
export async function putFile(name: string, bytes: Uint8Array, type: string): Promise<string> {
  const had = await fetch(objectUrl(name), { signal: AbortSignal.timeout(15_000) });
  if (had.ok) {
    const d = (await had.json()) as { size?: string; downloadTokens?: string };
    if (Number(d.size) === bytes.length && tokenOf(d)) return publicUrl(name, tokenOf(d));
  }
  const r = await fetch(`${ST_HOST()}/v0/b/${BUCKET}/o?uploadType=media&name=${encodeURIComponent(name)}`, {
    method: 'POST', headers: { 'Content-Type': type }, body: bytes as unknown as BodyInit, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`upload ${r.status}`);
  return publicUrl(name, tokenOf((await r.json()) as { downloadTokens?: string }));
}
