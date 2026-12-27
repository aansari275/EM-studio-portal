import sharp from 'sharp';

/**
 * Small copies of the library's photos (27 Dec 2026), in place of Netlify's image service, with the same address form:
 *
 *   /.netlify/images?url=<photo>&w=&h=&fit=contain&fm=webp|jpg|png&q=
 *
 * so every address already written down (buyer links, the ERP, mails sent from the CRM) goes on working on
 * studio.easternmills.com. Only photos of our own bucket. The answer never changes for an address, so the browser and
 * Google's network in front of it keep it for a year and the function runs once for each size.
 */
const OURS = /^https:\/\/(firebasestorage\.googleapis\.com\/v0\/b\/(easternmillscom\.firebasestorage\.app|easternmillscom\.appspot\.com|kapetto-daa5e\.firebasestorage\.app)\/o\/|storage\.googleapis\.com\/easternmillscom\.firebasestorage\.app\/)/;
const MAX_IN = 40 * 1024 * 1024;
const whole = (s: string | null, lo: number, hi: number): number | undefined => { const n = Math.round(Number(s)); return s && Number.isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, n)) : undefined; };
const no = (status: number, words: string) => new Response(words, { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': status >= 500 ? 'no-store' : 'public, max-age=60' } });
const CACHE = 'public, max-age=31536000, s-maxage=31536000, immutable';

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return no(405, 'GET only');
  const q = new URL(req.url).searchParams, src = q.get('url') || '';
  if (!OURS.test(src)) return no(400, 'Not one of our photos');
  const from = process.env.TEST_STORAGE ? src.replace('https://firebasestorage.googleapis.com', process.env.TEST_STORAGE) : src;
  const w = whole(q.get('w'), 16, 4000), h = whole(q.get('h'), 16, 4000), fm = q.get('fm') || 'jpg', quality = whole(q.get('q'), 20, 95) ?? 75;
  let res: Response;
  try { res = await fetch(from, { signal: AbortSignal.timeout(20_000) }); } catch { return no(504, 'The photo did not answer'); }
  if (!res.ok) return no(res.status === 404 || res.status === 403 ? 404 : 502, 'No photo there');
  if (Number(res.headers.get('content-length') || 0) > MAX_IN) return no(413, 'Too large');
  const bytes = Buffer.from(await res.arrayBuffer());
  try {
    let img = sharp(bytes, { failOn: 'none', limitInputPixels: 120_000_000 }).rotate();
    if (w || h) img = img.resize({ width: w, height: h, fit: 'inside', withoutEnlargement: true });
    const out = await (fm === 'webp' ? img.webp({ quality, effort: 3 }) : fm === 'png' ? img.png({ compressionLevel: 8 }) : img.jpeg({ quality, mozjpeg: true })).toBuffer();
    return new Response(new Uint8Array(out), { headers: { 'Content-Type': fm === 'webp' ? 'image/webp' : fm === 'png' ? 'image/png' : 'image/jpeg', 'Cache-Control': CACHE, 'Access-Control-Allow-Origin': '*' } });
  } catch {
    return no(415, 'This file is not a photo');
  }
};
