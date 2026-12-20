/**
 * Library index rows, filters, search and sort. Pure: no imports, so the same
 * file runs in the browser, in the Netlify scheduled function and in
 * `node --experimental-strip-types scripts/build-library-index.mts`.
 *
 * Why an index at all: the library is two collections (showroom_products,
 * ~16.6k docs, and the PPT archive em_products, ~21k docs). Numbered pages,
 * "Page 3 of 391", jump to any page, filter counts and filters that combine
 * with search cannot be done with Firestore cursors over two collections with
 * hand typed values ("Hand Knotted", "HAND KNOTTED", "Han D Knotted"). So a
 * slim row per record (text fields only, no photo arrays) is precomputed into
 * `library_index/*` by a script / scheduled function, gzip compressed, read once
 * per session (about 6 document reads), and everything else (search, filters,
 * counts, pages) runs on it in memory. Only the 60 records on screen are read
 * in full. See CLAUDE.md "Library index, pages and filters".
 */

/** Matches the normalisation used when the archive was indexed. */
export function normStyle(s: string): string {
  return (s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '').replace(/^EM-/, '');
}

/** Trailing number of a style; selection sheets drop the MA/FA/CO infix. */
export function serialOf(s: string): string {
  const bits = normStyle(s).split('-').filter((p) => /^\d+$/.test(p));
  return bits.length ? bits[bits.length - 1] : '';
}

/**
 * The archive was typed by hand over years: "WOOL", "Wool" and "W OOL" are the
 * same thing. Collapse the noise so a value displays consistently.
 */
export function tidy(v: unknown): string {
  let t = (v ?? '').toString().replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = t.replace(/\s*Production Technique\s*:?\s*$/i, '').trim();
  t = t.replace(/\b([A-Z])\s([A-Z]{2,})\b/g, '$1$2');
  if (t === t.toUpperCase() || t === t.toLowerCase()) {
    t = t.toLowerCase().replace(/\b[a-z]/g, (m) => m.toUpperCase());
  }
  return t;
}

/**
 * Constructions, canonicalised. Stripping every non-letter before matching
 * collapses "Hand Knotted", "Handknotted" and "Han D Knotted". The showroom
 * `category` slugs ("hand-loomed", "hand-knotted") map here too.
 */
const CONSTRUCTIONS: Record<string, string> = {
  HANDKNOTTED: 'Hand Knotted',
  HANDTUFTED: 'Hand Tufted',
  HANDWOVEN: 'Hand Woven',
  HANDLOOM: 'Handloom',
  HANDLOOMED: 'Handloom',
  HANDLOOMTUFT: 'Handloom Tuft',
  LOOMKNOTTED: 'Loom Knotted',
  INDONEPALI: 'Indo Nepali',
  NEPALI: 'Nepali',
  PITLOOM: 'Pitloom',
  BROADLOOM: 'Broadloom',
  MACHINEMADE: 'Machine Made',
  JAQUARD: 'Jacquard',
  JACQUARD: 'Jacquard',
  FLATWEAVE: 'Flatweave',
  FLATWOVEN: 'Flatweave',
};

/** True only for values we recognise, so junk never becomes a filter. */
export function canonicalConstruction(v: unknown): string {
  const key = (v ?? '').toString().toUpperCase().replace(/[^A-Z]/g, '');
  return CONSTRUCTIONS[key] || '';
}

/** Season from the style number: EM-23-MA-6255 is 2023. Typos past 2026 are dropped. */
export function styleYear(styleNumber: string): string {
  const m = (styleNumber || '').toUpperCase().replace(/[\s._/]+/g, '-').match(/^EM-?(\d{2})-/);
  if (!m) return '';
  const y = Number(m[1]);
  return y > 26 ? '' : `20${m[1]}`;
}

/** Phrases first, so "ART SILK" is viscose and not silk. */
const FIBRES: [RegExp, string][] = [
  [/\b(ART SILK|BAMBOO SILK|BAMBOO|VISCOSE|RAYON)\b/g, 'Viscose'],
  [/\b(TENCEL|LYOCELL)\b/g, 'Tencel'],
  [/\b(POLYESTER|PET|RPET|RECYCLED PET)\b/g, 'Polyester'],
  [/\b(POLYPROPYLENE|PP|OLEFIN)\b/g, 'Polypropylene'],
  [/\b(NZ WOOL|WOOL|WOOLEN|WOOLLEN)\b/g, 'Wool'],
  [/\bCOTTON\b/g, 'Cotton'],
  [/\bSILK\b/g, 'Silk'],
  [/\bJUTE\b/g, 'Jute'],
  [/\bHEMP\b/g, 'Hemp'],
  [/\bLINEN\b/g, 'Linen'],
  [/\bNYLON\b/g, 'Nylon'],
  [/\bACRYLIC\b/g, 'Acrylic'],
  [/\bLEATHER\b/g, 'Leather'],
  [/\b(SISAL|SEAGRASS)\b/g, 'Sisal'],
  [/\bLUREX\b/g, 'Lurex'],
  [/\bMOHAIR\b/g, 'Mohair'],
];

export function fibresOf(material: string): string[] {
  let t = ` ${tidy(material).toUpperCase().replace(/[^A-Z]+/g, ' ')} `;
  const out = new Set<string>();
  for (const [re, name] of FIBRES) {
    if (re.test(t)) out.add(name);
    re.lastIndex = 0;
    t = t.replace(re, ' ');
  }
  return [...out];
}

const COLOURS: Record<string, string> = {
  BEIGE: 'Beige', TAN: 'Beige', CAMEL: 'Beige', TAUPE: 'Beige', SAND: 'Beige', OAT: 'Beige',
  GREY: 'Grey', GRAY: 'Grey', CHARCOAL: 'Grey', SILVER: 'Grey',
  WHITE: 'White', OFFWHITE: 'White',
  IVORY: 'Ivory', CREAM: 'Ivory', ECRU: 'Ivory',
  BLACK: 'Black',
  BLUE: 'Blue', NAVY: 'Blue', INDIGO: 'Blue', TEAL: 'Blue', AQUA: 'Blue',
  GREEN: 'Green', OLIVE: 'Green', SAGE: 'Green', MINT: 'Green',
  RED: 'Red', RUST: 'Red', TERRACOTTA: 'Red', BURGUNDY: 'Red', MAROON: 'Red',
  PINK: 'Pink', BLUSH: 'Pink', ROSE: 'Pink',
  BROWN: 'Brown', CHOCOLATE: 'Brown', COFFEE: 'Brown',
  NATURAL: 'Natural',
  MULTI: 'Multi', MULTY: 'Multi', MULTICOLOR: 'Multi', MULTICOLOUR: 'Multi',
  YELLOW: 'Yellow', MUSTARD: 'Yellow', GOLD: 'Yellow', OCHRE: 'Yellow',
  ORANGE: 'Orange', PEACH: 'Orange', COPPER: 'Orange',
  PURPLE: 'Purple', LILAC: 'Purple', LAVENDER: 'Purple', MAUVE: 'Purple', VIOLET: 'Purple',
};

/** Colour families named in a free colour text ("BLACK-WHITE" is Black and White). */
export function colourFamilies(text: string): string[] {
  const out = new Set<string>();
  for (const w of (text || '').toUpperCase().replace(/OFF[\s-]?WHITE/g, 'OFFWHITE').split(/[^A-Z]+/)) {
    const f = COLOURS[w];
    if (f) out.add(f);
  }
  return [...out];
}

export const SOURCES = ['Showroom', 'Heimtextil 2026', 'Archive'] as const;

/**
 * One record as stored in the index. Short keys keep the gzip small.
 * i id ("em:" prefix for the archive, like the library), s style, n display
 * name when it says more than the style, b design (base style), c colour,
 * m materials, t construction text, z size, g gsm, tg tags, a added (ms, 0 for
 * the archive), u last updated (ms, only when later than a; rows built before
 * 2 Dec 2026 have none), o source, p has a photo (1/0).
 */
export interface IndexRow {
  i: string; s: string; n?: string; b?: string; c?: string; m?: string; t?: string;
  z?: string; g?: string; tg?: string[]; a?: number; u?: number; o: string; p: 0 | 1;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const flat = (v: unknown): string =>
  Array.isArray(v) ? v.map((m: any) => (typeof m === 'string' ? m : m?.name || '')).filter(Boolean).join(', ') : str(v);
const ms = (v: unknown): number => {
  if (!v) return 0;
  if (typeof v === 'string') return Date.parse(v) || 0;
  if (typeof v === 'number') return v;
  if (typeof (v as any).toMillis === 'function') return (v as any).toMillis();
  if (typeof (v as any).seconds === 'number') return (v as any).seconds * 1000;
  return 0;
};
/** Last updated, kept only when it says more than the added date (keeps the index small). */
const updated = (d: any, added: number) => {
  const u = ms(d.updatedAt);
  return u > added ? { u } : {};
};
const tagList = (v: unknown): string[] | undefined => {
  const t = Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : [];
  return t.length ? t : undefined;
};

/** A showroom_products document (plain decoded fields) as an index row, or null when soft deleted. */
export function showroomRow(id: string, d: any): IndexRow | null {
  if (d.deletedAt) return null;
  const s = str(d.styleNumber) || str(d.displayName);
  const n = str(d.displayName);
  const a = ms(d.createdAt);
  return {
    i: id, s,
    ...(n && n !== s ? { n } : {}),
    ...(str(d.baseStyleNumber) && str(d.baseStyleNumber) !== s ? { b: str(d.baseStyleNumber) } : {}),
    ...(str(d.color) ? { c: str(d.color) } : {}),
    ...(flat(d.materials) ? { m: flat(d.materials) } : {}),
    // The category slug ("hand-loomed") carries the construction on records
    // whose construction field is empty. "Area Rug" is not one and is dropped.
    ...(str(d.construction) || canonicalConstruction(d.category)
      ? { t: str(d.construction) || canonicalConstruction(d.category) } : {}),
    ...(str(d.size) ? { z: str(d.size) } : {}),
    ...(str(d.gsm) ? { g: str(d.gsm) } : {}),
    ...(tagList(d.tags) ? { tg: tagList(d.tags) } : {}),
    a,
    ...updated(d, a),
    o: str(d.source) === 'Heimtextil 2026' ? 'Heimtextil 2026' : 'Showroom',
    p: str(d.firebaseUrl) || str(d.imageUrl) || (Array.isArray(d.additionalImages) && d.additionalImages.length) ? 1 : 0,
  };
}

/** An em_products document as an index row. Ids carry the library's "em:" prefix. */
export function archiveRow(id: string, d: any): IndexRow | null {
  if (d.deletedAt) return null;
  const s = str(d.styleDisplay) || `EM-${str(d.styleKey) || str(d.style)}`;
  const photos = Array.isArray(d.photos) ? d.photos.filter((p: any) => p?.url) : [];
  const c = tidy(d.color);
  const t = canonicalConstruction(d.category) || tidy(d.category);
  return {
    i: `em:${id}`, s,
    ...(c ? { c } : {}),
    ...(tidy(d.material) ? { m: tidy(d.material) } : {}),
    ...(t ? { t } : {}),
    ...(tidy(d.size) ? { z: tidy(d.size) } : {}),
    ...(tidy(d.gsm) ? { g: tidy(d.gsm) } : {}),
    ...(tagList(d.tags) ? { tg: tagList(d.tags) } : {}),
    a: 0,
    ...updated(d, 0),
    o: 'Archive',
    p: photos.length ? 1 : 0,
  };
}

/** A row with everything search and filters need worked out once. */
export interface Entry {
  row: IndexRow;
  text: string;
  key: string;
  serial: string;
  year: string;
  construction: string;
  fibres: string[];
  colours: string[];
  tags: string[];
  /** Last change: updated if the row has it, else added (0 when neither is known). */
  updated: number;
  /** Style number for A to Z: normalised, and a typed gap inside a number closed ("EM-1 8-BD" is 18-BD). */
  styleSort: string;
}

export function toEntry(r: IndexRow): Entry {
  const key = normStyle(r.s);
  // Older showroom records carry the colour only in the style number
  // (EM-19-BD-197-RED-BEIGE), so the suffix after the design counts too.
  const suffix = r.i.startsWith('em:') ? '' : key.replace(normStyle(r.b || ''), '');
  return {
    row: r,
    text: [r.i, r.s, r.n, r.b, r.c, r.m, r.t, r.z, r.g].filter(Boolean).join(' ').toLowerCase(),
    key,
    serial: serialOf(r.s),
    year: styleYear(r.s),
    construction: canonicalConstruction(r.t),
    fibres: fibresOf(r.m || ''),
    colours: colourFamilies(`${r.c || ''} ${suffix}`),
    tags: r.tg || [],
    updated: Math.max(r.u || 0, r.a || 0),
    styleSort: normStyle((r.s || '').replace(/(\d)\s+(?=\d)/g, '$1')),
  };
}

const dupKey = (r: IndexRow) => `${normStyle(r.s)}|${(r.c || '').toUpperCase().trim()}`;

/**
 * Same rule as library.ts dedupe(): every showroom record is kept, an archive
 * copy of a style and colour the showroom already has is dropped.
 */
export function dedupeRows(rows: IndexRow[]): IndexRow[] {
  const showroom = new Set<string>();
  for (const r of rows) if (!r.i.startsWith('em:')) showroom.add(dupKey(r));
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (seen.has(r.i)) return false;
    seen.add(r.i);
    return !r.i.startsWith('em:') || !showroom.has(dupKey(r));
  });
}

/** Newest season first, then the most recently added, then the higher serial. */
export function compareEntries(a: Entry, b: Entry): number {
  if (a.year !== b.year) return a.year < b.year ? 1 : -1;
  const aa = a.row.a || 0, ba = b.row.a || 0;
  if (aa !== ba) return ba - aa;
  const sa = Number(a.serial) || 0, sb = Number(b.serial) || 0;
  if (sa !== sb) return sb - sa;
  return a.row.s < b.row.s ? -1 : a.row.s > b.row.s ? 1 : 0;
}

// ---------------------------------------------------------------- sort

/**
 * Orders the library can be shown in. Every one runs on the index row, in
 * memory, so it combines with search, filters, tags and pages. Ties fall back
 * to newest season, so a sort never shuffles equal records between pages.
 */
export const SORTS = [
  { id: 'added', label: 'Recently added' },
  { id: 'new', label: 'Newest season' },
  { id: 'old', label: 'Oldest season' },
  { id: 'updated', label: 'Recently updated' },
  { id: 'az', label: 'Style number A to Z' },
  { id: 'za', label: 'Style number Z to A' },
  { id: 'photo', label: 'Photo ready first' },
  { id: 'nophoto', label: 'Needs photo first' },
  { id: 'tagged', label: 'Tagged first' },
] as const;
export type SortKey = (typeof SORTS)[number]['id'];
/** Latest added first (owner, 20 Dec 2026): new photos of an older style used to sit below every newer season. */
export const DEFAULT_SORT: SortKey = 'added';

export function sortFromParams(p: URLSearchParams): SortKey {
  const v = p.get('sort');
  return SORTS.some((s) => s.id === v) ? (v as SortKey) : DEFAULT_SORT;
}

const styleCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Oldest season first (no season last), then the earliest added, then the lower serial. */
function compareOldest(a: Entry, b: Entry): number {
  if (a.year !== b.year) {
    if (!a.year) return 1;
    if (!b.year) return -1;
    return a.year < b.year ? -1 : 1;
  }
  const aa = a.row.a || 0, ba = b.row.a || 0;
  if (aa !== ba) return aa - ba;
  const sa = Number(a.serial) || 0, sb = Number(b.serial) || 0;
  if (sa !== sb) return sa - sb;
  return a.row.s < b.row.s ? -1 : a.row.s > b.row.s ? 1 : 0;
}

/** Style numbers in reading order, numbers as numbers (EM-9 before EM-17); blank last either way. */
function compareStyle(a: Entry, b: Entry, dir: 1 | -1): number {
  if (!a.styleSort !== !b.styleSort) return a.styleSort ? -1 : 1;
  return dir * styleCollator.compare(a.styleSort, b.styleSort) || compareEntries(a, b);
}

export function comparatorFor(sort: SortKey): (a: Entry, b: Entry) => number {
  switch (sort) {
    case 'old': return compareOldest;
    case 'added': return (a, b) => (b.row.a || 0) - (a.row.a || 0) || compareEntries(a, b);
    case 'updated': return (a, b) => b.updated - a.updated || compareEntries(a, b);
    case 'az': return (a, b) => compareStyle(a, b, 1);
    case 'za': return (a, b) => compareStyle(a, b, -1);
    case 'photo': return (a, b) => b.row.p - a.row.p || compareEntries(a, b);
    case 'nophoto': return (a, b) => a.row.p - b.row.p || compareEntries(a, b);
    case 'tagged': return (a, b) => Number(b.tags.length > 0) - Number(a.tags.length > 0) || compareEntries(a, b);
    default: return compareEntries;
  }
}

/** The order the index is kept in (libraryIndex.ts), so the default needs no second sort. */
export const compareDefault = comparatorFor(DEFAULT_SORT);

/** A sorted copy; the default order is returned as given (the index and search already keep it). */
export function sortEntries(entries: Entry[], sort: SortKey): Entry[] {
  return sort === DEFAULT_SORT ? entries : [...entries].sort(comparatorFor(sort));
}

// ---------------------------------------------------------------- filters

export const FILTER_KEYS = ['con', 'mat', 'col', 'yr', 'tag', 'src'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type Filters = Record<FilterKey, string[]> & { photos: boolean };

export const FILTER_LABELS: Record<FilterKey, string> = {
  con: 'Construction', mat: 'Material', col: 'Colour', yr: 'Season', tag: 'Tag', src: 'Collection',
};

export const emptyFilters = (): Filters => ({ con: [], mat: [], col: [], yr: [], tag: [], src: [], photos: false });

export function activeCount(f: Filters): number {
  return FILTER_KEYS.reduce((n, k) => n + f[k].length, 0) + (f.photos ? 1 : 0);
}

/** Values of one filter a record carries. */
export function valuesOf(e: Entry, k: FilterKey): string[] {
  switch (k) {
    case 'con': return e.construction ? [e.construction] : [];
    case 'mat': return e.fibres;
    case 'col': return e.colours;
    case 'yr': return e.year ? [e.year] : [];
    case 'tag': return e.tags;
    case 'src': return [e.row.o];
  }
}

/** OR within a filter, AND across filters. `skip` leaves one filter out, for its own counts. */
export function passes(e: Entry, f: Filters, skip?: FilterKey): boolean {
  for (const k of FILTER_KEYS) {
    if (k === skip || !f[k].length) continue;
    const have = valuesOf(e, k);
    if (!f[k].some((v) => have.includes(v))) return false;
  }
  if (f.photos && e.row.p) return false;
  return true;
}

/** How many records each value would show, given the search and the other filters. */
export function facetCounts(entries: Entry[], f: Filters): Record<FilterKey, Map<string, number>> {
  const out = Object.fromEntries(FILTER_KEYS.map((k) => [k, new Map<string, number>()])) as Record<FilterKey, Map<string, number>>;
  for (const e of entries) {
    for (const k of FILTER_KEYS) {
      if (!passes(e, f, k)) continue;
      for (const v of valuesOf(e, k)) out[k].set(v, (out[k].get(v) || 0) + 1);
    }
  }
  return out;
}

export function filtersFromParams(p: URLSearchParams): Filters {
  const f = emptyFilters();
  for (const k of FILTER_KEYS) f[k] = [...new Set(p.getAll(k).map((v) => v.trim()).filter(Boolean))];
  f.photos = p.get('photos') === 'needs';
  return f;
}

/** Filters, search, sort and page as a query string, so a filtered view can be shared. */
export function paramsFor(f: Filters, q: string, page: number, sort: SortKey = DEFAULT_SORT): URLSearchParams {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  for (const k of FILTER_KEYS) for (const v of f[k]) p.append(k, v);
  if (f.photos) p.set('photos', 'needs');
  if (sort !== DEFAULT_SORT) p.set('sort', sort);
  if (page > 1) p.set('page', String(page));
  return p;
}

// ---------------------------------------------------------------- search

/**
 * Tags a typed term points at: case-insensitive, partial ("swed" finds
 * "Swedish Flatweave"). Only once the term has three characters and two
 * letters, so a style number like "20" does not pull in "Heimtextil 2026".
 */
export function tagsMatching(term: string, tags: string[]): string[] {
  const t = term.trim().toLowerCase();
  if (t.length < 3 || (t.match(/[a-z]/g) || []).length < 2) return [];
  return tags.filter((tag) => tag.toLowerCase().includes(t));
}

/**
 * The same matches the old search gave, over both collections: substring of
 * the text fields (showroom /api/search), a style prefix and, for a style
 * shaped term, a serial prefix ("25-9995", "9995") as the archive query did.
 */
export function searchMatcher(term: string, tagHits: string[]): (e: Entry) => boolean {
  const t = term.trim().toLowerCase();
  if (!t) return () => true;
  const key = normStyle(t);
  const styleShaped = /^(em[\s.-]*)?\d[\d\s.-]*$/i.test(t) || /^(em[\s.-]*)?\d{2}[\s.-]+[a-z]{2}\b/i.test(t);
  const serial = styleShaped ? serialOf(t) : '';
  const tagSet = new Set(tagHits);
  return (e) =>
    e.text.includes(t) ||
    (!!key && e.key.startsWith(key)) ||
    (!!serial && e.serial.startsWith(serial)) ||
    (tagSet.size > 0 && e.tags.some((x) => tagSet.has(x)));
}

/** Match a typed tag to the spelling already in use, so "punja" does not make a second "Punja". */
export function canonicalTag(input: string, known: string[]): string {
  const t = input.replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return known.find((k) => k.toLowerCase() === t.toLowerCase()) || t;
}

export const PAGE_SIZE = 60;
