import { describe, it, expect } from 'vitest';
import {
  archiveRow, showroomRow, toEntry, dedupeRows, compareEntries, searchMatcher, tagsMatching, canonicalTag,
  passes, facetCounts, emptyFilters, filtersFromParams, paramsFor, fibresOf, colourFamilies, canonicalConstruction,
  sortEntries, sortFromParams, SORTS, DEFAULT_SORT, comparatorFor, compareDefault,
} from './libraryFacets';

const sr = (id: string, d: Record<string, unknown>) => toEntry(showroomRow(id, d)!);
const em = (id: string, d: Record<string, unknown>) => toEntry(archiveRow(id, d)!);

describe('library facets', () => {
  it('canonicalises constructions, fibres and colours', () => {
    expect(canonicalConstruction('hand-loomed')).toBe('Handloom');
    expect(canonicalConstruction('Han D Knotted')).toBe('Hand Knotted');
    expect(canonicalConstruction('Area Rug')).toBe('');
    expect(fibresOf('Wool, Art Silk')).toEqual(['Viscose', 'Wool']);
    expect(fibresOf('W OOL')).toEqual(['Wool']);
    expect(fibresOf('PET YARN')).toEqual(['Polyester']);
    expect(colourFamilies('BLACK-WHITE')).toEqual(['Black', 'White']);
    expect(colourFamilies('Off White / Navy')).toEqual(['White', 'Blue']);
  });

  it('builds rows from both collections and skips soft deleted ones', () => {
    expect(showroomRow('x', { styleNumber: 'EM-1', deletedAt: 'now' })).toBeNull();
    const a = em('abc', { styleDisplay: 'EM-19-BD-201', category: 'HAND WOVEN', tags: ['Punja'], photos: [{ url: 'u' }] });
    expect(a.row.i).toBe('em:abc');
    expect(a.construction).toBe('Hand Woven');
    expect(a.year).toBe('2019');
    expect(a.tags).toEqual(['Punja']);
    const s = sr('s1', { styleNumber: 'EM-19-BD-197-RED-BEIGE', baseStyleNumber: 'EM-19-BD-197', category: 'hand-loomed', firebaseUrl: 'u' });
    expect(s.colours).toEqual(['Red', 'Beige']);
    expect(s.construction).toBe('Handloom');
  });

  it('drops an archive copy the showroom already has, like library.ts', () => {
    const rows = [
      showroomRow('s', { styleNumber: 'EM-20-MA-1', color: 'Grey' })!,
      archiveRow('a', { styleDisplay: 'EM-20-MA-1', color: 'GREY' })!,
      archiveRow('b', { styleDisplay: 'EM-20-MA-2', color: 'Grey' })!,
    ];
    expect(dedupeRows(rows).map((r) => r.i)).toEqual(['s', 'em:b']);
  });

  it('sorts newest season first', () => {
    const list = [em('a', { styleDisplay: 'EM-19-MA-5' }), sr('b', { styleNumber: 'EM-25-MA-9' }), em('c', { styleDisplay: 'EM-25-MA-10' })];
    expect(list.sort(compareEntries).map((e) => e.row.s)).toEqual(['EM-25-MA-10', 'EM-25-MA-9', 'EM-19-MA-5']);
  });

  it('finds tags by part of the name, case insensitive, but not from a style number', () => {
    const tags = ['Swedish Flatweave', 'Punja', 'Flatweave', 'Heimtextil 2026'];
    expect(tagsMatching('swed', tags)).toEqual(['Swedish Flatweave']);
    expect(tagsMatching('PUNJA', tags)).toEqual(['Punja']);
    expect(tagsMatching('flatweave', tags)).toEqual(['Swedish Flatweave', 'Flatweave']);
    expect(tagsMatching('20', tags)).toEqual([]);
    expect(canonicalTag('  punja ', tags)).toBe('Punja');
    expect(canonicalTag('New one', tags)).toBe('New one');
    const e = em('a', { styleDisplay: 'EM-19-BD-201', tags: ['Punja'] });
    expect(searchMatcher('punja', ['Punja'])(e)).toBe(true);
    expect(searchMatcher('19-bd-2', [])(e)).toBe(true);
    expect(searchMatcher('201', [])(e)).toBe(true);
    expect(searchMatcher('wool', [])(e)).toBe(false);
  });

  it('filters: OR within one, AND across, counts leave their own filter out', () => {
    const a = em('a', { styleDisplay: 'EM-19-BD-1', category: 'Hand Woven', material: 'Wool' });
    const b = em('b', { styleDisplay: 'EM-20-BD-2', category: 'Hand Knotted', material: 'Wool' });
    const c = em('c', { styleDisplay: 'EM-20-BD-3', category: 'Hand Knotted', material: 'Jute' });
    const f = { ...emptyFilters(), con: ['Hand Knotted', 'Hand Woven'], mat: ['Wool'] };
    expect([a, b, c].filter((e) => passes(e, f)).map((e) => e.row.i)).toEqual(['em:a', 'em:b']);
    const counts = facetCounts([a, b, c], f);
    expect(counts.mat.get('Jute')).toBe(1);
    expect(counts.con.get('Hand Knotted')).toBe(1);
  });

  it('round trips filters through the URL', () => {
    const f = { ...emptyFilters(), con: ['Hand Knotted'], tag: ['Swedish Flatweave', 'Punja'], photos: true };
    const p = paramsFor(f, 'grey', 3);
    expect(p.get('page')).toBe('3');
    expect(filtersFromParams(new URLSearchParams(p.toString()))).toEqual(f);
  });
  it('keeps updatedAt on a row only when it is later than the added date', () => {
    expect(showroomRow('s', { styleNumber: 'EM-1', createdAt: 1000, updatedAt: 5000 })!.u).toBe(5000);
    expect(showroomRow('s', { styleNumber: 'EM-1', createdAt: 5000, updatedAt: 5000 })!.u).toBeUndefined();
    expect(archiveRow('a', { styleDisplay: 'EM-1', updatedAt: '2026-09-24T16:14:13.144Z' })!.u).toBe(Date.parse('2026-09-24T16:14:13.144Z'));
    expect(sr('s', { styleNumber: 'EM-1', createdAt: 1000 }).updated).toBe(1000);
  });

  it('sorts every way the bar offers, ties falling back to newest season', () => {
    const a = sr('a', { styleNumber: 'EM-25-MA-9', createdAt: 3000, updatedAt: 3500, firebaseUrl: 'u' });
    const b = sr('b', { styleNumber: 'EM-25-MA-10', createdAt: 2000, updatedAt: 9000, tags: ['Punja'] });
    const c = em('c', { styleDisplay: 'EM-19-MA-5', photos: [{ url: 'u' }], updatedAt: 4000 });
    const d = sr('d', { styleNumber: 'OLD-STYLE', createdAt: 1000 });
    const order = (k: Parameters<typeof sortEntries>[1]) => [a, b, c, d].sort(comparatorFor(k)).map((e) => e.row.i);
    expect(order('new')).toEqual(['a', 'b', 'em:c', 'd']);
    expect(order('old')).toEqual(['em:c', 'b', 'a', 'd']);
    expect(order('added')).toEqual(['a', 'b', 'd', 'em:c']);
    expect(order('updated')).toEqual(['b', 'em:c', 'a', 'd']);
    expect(order('az')).toEqual(['em:c', 'a', 'b', 'd']);
    expect(order('za')).toEqual(['d', 'b', 'a', 'em:c']);
    expect(order('photo')).toEqual(['a', 'em:c', 'b', 'd']);
    expect(order('nophoto')).toEqual(['b', 'd', 'a', 'em:c']);
    expect(order('tagged')).toEqual(['b', 'a', 'em:c', 'd']);
    const typo = em('t', { styleDisplay: 'EM-2 0-CO-457' });
    expect(sortEntries([typo, c], 'az').map((e) => e.row.i)).toEqual(['em:c', 'em:t']);
    const input = [a, b];
    expect(sortEntries(input, DEFAULT_SORT)).toBe(input);
    expect(sortEntries([c, a], 'new').map((e) => e.row.i)).toEqual(['a', 'em:c']);
  });

  it('opens on the latest added, whatever season the style is from', () => {
    const oldSeasonToday = sr('today', { styleNumber: 'EM-25-FA-9745', createdAt: 9000 });
    const newSeasonBefore = sr('before', { styleNumber: 'EM-26-MA-10543', createdAt: 5000 });
    const archive = em('arc', { styleDisplay: 'EM-26-MA-1', updatedAt: 9999 });
    expect([archive, newSeasonBefore, oldSeasonToday].sort(compareDefault).map((e) => e.row.i))
      .toEqual(['today', 'before', 'em:arc']);
    expect(sortFromParams(new URLSearchParams(''))).toBe('added');
  });

  it('keeps the sort in the URL, default left out, junk ignored', () => {
    expect(SORTS.map((s) => s.label).join(' ')).not.toMatch(/[-\u2013\u2014]/);
    expect(paramsFor(emptyFilters(), '', 1).has('sort')).toBe(false);
    const p = paramsFor(emptyFilters(), 'grey', 2, 'za');
    expect(p.get('sort')).toBe('za');
    expect(sortFromParams(new URLSearchParams(p.toString()))).toBe('za');
    expect(sortFromParams(new URLSearchParams('sort=nonsense'))).toBe(DEFAULT_SORT);
  });
});
