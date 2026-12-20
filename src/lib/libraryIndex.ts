import {
  collection, doc, documentId, getDoc, getDocs, limit as qlimit, query, Timestamp, where,
} from 'firebase/firestore';
import { gunzipSync, strFromU8 } from 'fflate';
import { db, mapShowroomData, type ShowroomProduct } from './firebase';
import { mapEm } from './library';
import {
  archiveRow, compareDefault, dedupeRows, showroomRow, toEntry, type Entry, type IndexRow,
} from './libraryFacets';

/**
 * The library index in the browser. See libraryFacets.ts for why it exists and
 * netlify/lib/libraryIndex.mts for how it is built.
 *
 * Cost per page load: meta + 5 shards (6 reads) plus the records created,
 * edited or deleted since the build (indexed range queries, usually a handful).
 * Each page of 60 on screen is then read in full: at most 60 reads, in
 * `documentId in [...]` queries of 30.
 */
export interface LibraryIndex {
  builtAt: string;
  /** Deduped, in the library's default order (latest added first). */
  entries: Entry[];
  /** Every tag in use (index plus config/tags), for chips and autocomplete. */
  tags: string[];
}

function unpack(b64: string): IndexRow[] {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return JSON.parse(strFromU8(gunzipSync(u8)));
}

/** Records changed since the build, by any of the three fields a change leaves behind. */
async function changedSince(builtAt: string): Promise<{ rows: IndexRow[]; gone: string[] }> {
  const since = Timestamp.fromDate(new Date(builtAt));
  const sr = collection(db, 'showroom_products');
  const em = collection(db, 'em_products');
  const runs = await Promise.all([
    getDocs(query(sr, where('createdAt', '>', since), qlimit(2000))).then((s) => ({ em: false, s })),
    getDocs(query(sr, where('updatedAt', '>', since), qlimit(2000))).then((s) => ({ em: false, s })),
    getDocs(query(sr, where('deletedAt', '>', since), qlimit(2000))).then((s) => ({ em: false, s })),
    getDocs(query(em, where('updatedAt', '>', since), qlimit(2000))).then((s) => ({ em: true, s })),
    getDocs(query(em, where('deletedAt', '>', since), qlimit(2000))).then((s) => ({ em: true, s })),
  ].map((p) => p.catch(() => null)));
  const rows: IndexRow[] = [];
  const gone: string[] = [];
  for (const run of runs) {
    if (!run) continue;
    for (const d of run.s.docs) {
      const r = run.em ? archiveRow(d.id, d.data()) : showroomRow(d.id, d.data());
      if (r) rows.push(r); else gone.push(run.em ? `em:${d.id}` : d.id);
    }
  }
  return { rows, gone };
}

/** Every tag anyone has used, kept by tags.ts with arrayUnion. */
export async function getTagList(): Promise<string[]> {
  try {
    const snap = await getDoc(doc(db, 'config', 'tags'));
    const t = snap.data()?.tags;
    return Array.isArray(t) ? t.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function loadLibraryIndex(): Promise<LibraryIndex> {
  const meta = await getDoc(doc(db, 'library_index', 'meta'));
  const m = meta.data();
  if (!m || !m.shards) throw new Error('The library index has not been built.');
  const shardSnaps = await Promise.all(
    Array.from({ length: Number(m.shards) }, (_, i) => getDoc(doc(db, 'library_index', `shard_${i}`)))
  );
  const byId = new Map<string, IndexRow>();
  for (const s of shardSnaps) {
    const data = s.data()?.data;
    if (typeof data !== 'string') throw new Error('A library index shard is missing.');
    for (const r of unpack(data)) byId.set(r.i, r);
  }
  const [delta, extraTags] = await Promise.all([changedSince(String(m.builtAt)), getTagList()]);
  for (const r of delta.rows) byId.set(r.i, r);
  for (const id of delta.gone) byId.delete(id);
  const entries = dedupeRows([...byId.values()]).map(toEntry).sort(compareDefault);
  const tags = new Set<string>([...(Array.isArray(m.tags) ? m.tags : []), ...extraTags]);
  for (const e of entries) e.tags.forEach((t) => tags.add(t));
  return { builtAt: String(m.builtAt), entries, tags: [...tags].sort((a, b) => a.localeCompare(b)) };
}

/** Full records for the ids on screen, in the order given. Soft deleted ones are left out. */
export async function fetchRecords(ids: string[]): Promise<ShowroomProduct[]> {
  const sr = ids.filter((id) => !id.startsWith('em:'));
  const em = ids.filter((id) => id.startsWith('em:')).map((id) => id.slice(3));
  const chunks = <T,>(a: T[]) => Array.from({ length: Math.ceil(a.length / 30) }, (_, i) => a.slice(i * 30, i * 30 + 30));
  const got = new Map<string, ShowroomProduct>();
  await Promise.all([
    ...chunks(sr).map(async (c) => {
      const s = await getDocs(query(collection(db, 'showroom_products'), where(documentId(), 'in', c)));
      s.docs.forEach((d) => got.set(d.id, mapShowroomData(d.id, d.data())));
    }),
    ...chunks(em).map(async (c) => {
      const s = await getDocs(query(collection(db, 'em_products'), where(documentId(), 'in', c)));
      s.docs.forEach((d) => { const p = mapEm(d.id, d.data()); got.set(p.id, p); });
    }),
  ]);
  return ids.map((id) => got.get(id)).filter((p): p is ShowroomProduct => !!p && !p.deleted);
}

/**
 * Who carries a tag right now, read live (indexed array-contains on both
 * collections). The index can be a few hours old, a tag added a minute ago
 * must already filter. Exact value: Firestore matching is case sensitive, so
 * callers pass the spelling from the tag list.
 */
export async function liveTagMembers(tag: string): Promise<{ ids: string[]; rows: IndexRow[] }> {
  const [a, b] = await Promise.all([
    getDocs(query(collection(db, 'showroom_products'), where('tags', 'array-contains', tag), qlimit(3000))),
    getDocs(query(collection(db, 'em_products'), where('tags', 'array-contains', tag), qlimit(3000))),
  ]);
  const rows: IndexRow[] = [];
  for (const d of a.docs) { const r = showroomRow(d.id, d.data()); if (r) rows.push(r); }
  for (const d of b.docs) { const r = archiveRow(d.id, d.data()); if (r) rows.push(r); }
  return { ids: rows.map((r) => r.i), rows };
}

/**
 * The index with live tag membership laid over it: an entry carries a tag
 * exactly when the live read says so, and a tagged record missing from the
 * index (created after the build) is added.
 */
export function withLiveTags(entries: Entry[], live: Map<string, { ids: string[]; rows: IndexRow[] }>): Entry[] {
  if (!live.size) return entries;
  const sets = new Map([...live].map(([t, v]) => [t, new Set(v.ids)]));
  const have = new Set<string>();
  const out = entries.map((e) => {
    have.add(e.row.i);
    let tags = e.tags;
    for (const [t, ids] of sets) {
      const should = ids.has(e.row.i);
      if (should !== tags.includes(t)) tags = should ? [...tags, t] : tags.filter((x) => x !== t);
    }
    return tags === e.tags ? e : { ...e, tags, row: { ...e.row, tg: tags } };
  });
  const extra: Entry[] = [];
  for (const v of live.values()) {
    for (const r of v.rows) if (!have.has(r.i)) { have.add(r.i); extra.push(toEntry(r)); }
  }
  return extra.length ? [...out, ...extra].sort(compareDefault) : out;
}
