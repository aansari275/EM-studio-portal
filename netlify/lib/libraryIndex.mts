/**
 * Builds the library index (see src/lib/libraryFacets.ts and CLAUDE.md
 * "Library index, pages and filters").
 *
 * Reads the text fields of every showroom_products and em_products document
 * (two select queries, about 37.6k reads, ~10 s), turns each into a slim row,
 * gzips the rows into shards under 1 MB and writes the shards plus
 * `library_index/meta` in ONE commit, so a reader never sees half a build.
 * Only `library_index/*` is written. No product document is touched.
 *
 * Used by netlify/functions/library-index.mts (scheduled) and by
 * scripts/build-library-index.mts (by hand: npm run index:library).
 */
import { gzipSync, strToU8 } from 'fflate';
import { showroomRow, archiveRow, type IndexRow } from '../../src/lib/libraryFacets.ts';

const PROJECT = 'projects/easternmillscom/databases/(default)/documents';
const BASE = `https://firestore.googleapis.com/v1/${PROJECT}`;
const SHARD_BYTES = 700_000;

function decode(v: any): any {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, decode(x)]));
  return null;
}

async function scan(collectionId: string, fields: string[]): Promise<[string, any][]> {
  const res = await fetch(`${BASE}:runQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: { from: [{ collectionId }], select: { fields: fields.map((fieldPath) => ({ fieldPath })) } },
    }),
  });
  if (!res.ok) throw new Error(`${collectionId} scan ${res.status}`);
  const out: [string, any][] = [];
  for (const r of (await res.json()) as any[]) {
    if (!r.document) continue;
    out.push([r.document.name.split('/').pop(), decode({ mapValue: { fields: r.document.fields || {} } })]);
  }
  return out;
}

export async function buildLibraryIndex(log: (m: string) => void = () => {}) {
  const t0 = Date.now();
  const builtAt = new Date().toISOString();
  const [showroom, archive] = await Promise.all([
    scan('showroom_products', ['styleNumber', 'displayName', 'baseStyleNumber', 'color', 'materials', 'construction',
      'category', 'size', 'gsm', 'tags', 'createdAt', 'updatedAt', 'source', 'firebaseUrl', 'imageUrl', 'deletedAt']),
    scan('em_products', ['styleDisplay', 'styleKey', 'style', 'color', 'material', 'category', 'size', 'gsm',
      'tags', 'updatedAt', 'deletedAt', 'photos']),
  ]);
  log(`scanned ${showroom.length} showroom + ${archive.length} archive in ${Date.now() - t0} ms`);
  const rows: IndexRow[] = [
    ...showroom.map(([id, d]) => showroomRow(id, d)),
    ...archive.map(([id, d]) => archiveRow(id, d)),
  ].filter((r): r is IndexRow => !!r);

  // Shards: cut the row list so each gzipped, base64 shard stays well under
  // Firestore's 1 MiB document limit.
  const shards: string[] = [];
  let at = 0;
  let step = 8000;
  while (at < rows.length) {
    const part = rows.slice(at, at + step);
    const b64 = Buffer.from(gzipSync(strToU8(JSON.stringify(part)), { level: 9 })).toString('base64');
    if (b64.length > SHARD_BYTES && step > 500) { step = Math.floor(step / 2); continue; }
    shards.push(b64);
    at += part.length;
  }
  const tags = [...new Set(rows.flatMap((r) => r.tg || []))].sort();
  const doc = (id: string, fields: Record<string, any>) => ({ update: { name: `${PROJECT}/library_index/${id}`, fields } });
  const writes = [
    ...shards.map((s, i) => doc(`shard_${i}`, { data: { stringValue: s }, builtAt: { stringValue: builtAt } })),
    doc('meta', {
      builtAt: { stringValue: builtAt },
      shards: { integerValue: String(shards.length) },
      rows: { integerValue: String(rows.length) },
      tags: { arrayValue: { values: tags.map((t) => ({ stringValue: t })) } },
      format: { integerValue: '1' },
    }),
  ];
  const res = await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) throw new Error(`commit ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const bytes = shards.reduce((n, s) => n + s.length, 0);
  log(`wrote ${rows.length} rows in ${shards.length} shards (${Math.round(bytes / 1024)} KB) in ${Date.now() - t0} ms`);
  return { builtAt, rows: rows.length, shards: shards.length, bytes, ms: Date.now() - t0 };
}
