import { describe, expect, it } from 'vitest';
import { fieldChange, needsPhoto, rugsOf, sameId, shotsOf, steady, studioUrl, todoWords, type RecapDoc, type RecapItem, type RecapPhoto } from './recap';

const item = (o: Partial<RecapItem> = {}): RecapItem => ({ id: 'i1', position: 1, style_no: 'EM-26-MA-10399', construction: null, material: null, colour: null, size: null, label: null, front_pick: 'meeting', studio_photo: null, studio_colour: null, photo_ok: false, ...o });
const photo = (o: Partial<RecapPhoto>): RecapPhoto => ({ id: 'p1', item_id: 'i1', kind: 'front', w: 1, h: 1, caption: null, position: 1, url: 'https://x/p1', thumb: 'https://x/p1-t', ...o });
const doc = (items: RecapItem[], photos: RecapPhoto[]): RecapDoc => ({ recap: { id: 'r', buyer: 'ZZT', place: 'showroom', city: null, meeting_date: '2026-12-22', photos_done_at: null }, items, photos });

describe('recap', () => {
  it('shows the proper photo the recap points at, and nothing while the meeting photo stands', () => {
    const photos = [photo({}), photo({ id: 'c1', kind: 'clean', url: 'https://x/c1', thumb: 'https://x/c1-t' }), photo({ id: 'c2', kind: 'clean', url: 'https://x/c2', thumb: 'https://x/c2-t' })];
    expect(rugsOf(doc([item()], photos))[0].proper).toBeNull();
    expect(rugsOf(doc([item({ front_pick: 'clean' })], photos))[0].proper).toEqual({ src: 'https://x/c2-t', big: 'https://x/c2', from: 'upload' });
  });
  it('a Library photo shows from the recap copy when there is one, else from the Library', () => {
    const i = item({ front_pick: 'studio', studio_photo: 'fb:products%2Fa.jpg?alt=media' });
    expect(rugsOf(doc([i], []))[0].proper?.src).toBe(studioUrl('fb:products%2Fa.jpg?alt=media'));
    expect(rugsOf(doc([i], [photo({ id: 's', kind: 'studio', caption: 'fb:other', thumb: 'https://x/other' })]))[0].proper?.src).toContain('firebasestorage');
    expect(rugsOf(doc([i], [photo({ id: 's', kind: 'studio', caption: i.studio_photo, thumb: 'https://x/s-t' })]))[0].proper?.src).toBe('https://x/s-t');
  });
  it('counts what is left to do', () => {
    expect(needsPhoto(item())).toBe(true);
    expect(needsPhoto(item({ photo_ok: true }))).toBe(false);
    expect(todoWords({ items: 30, todo: 6, photos_done_at: null })).toBe('6 of 30 rugs to do');
    expect(todoWords({ items: 1, todo: 1, photos_done_at: null })).toBe('1 of 1 rug to do');
    expect(todoWords({ items: 30, todo: 0, photos_done_at: null })).toBe('All photos in');
    expect(todoWords({ items: 30, todo: 6, photos_done_at: '2026-12-22' })).toBe('Photos done');
  });
  it('a corrected word drops its doubt mark and nothing else', () => {
    const i = item({ label: { check: ['colour', 'style_no'], match: 'near', suggest: 'X' } });
    expect(fieldChange(i, 'colour', ' Ivory ')).toEqual({ id: 'i1', colour: 'Ivory', label: { check: ['style_no'], match: 'near', suggest: 'X', by: 'hand' } });
    expect(fieldChange(i, 'style_no', 'EM-1')).toEqual({ id: 'i1', style_no: 'EM-1', label: { check: ['colour'], by: 'hand' } });
  });
  it('one photo per colourway', () => {
    expect(shotsOf({ design_no: 'D', construction: null, images: ['a', 'b'], hero: 'h', colourways: [{ style: 'D-RED', colour: 'Red', img: 1 }, { style: 'D-X' }] })).toEqual([{ photo: 'b', colour: 'Red', style: 'D-RED' }]);
    expect(shotsOf({ design_no: 'D', construction: null, images: ['a'], colourways: [] })).toEqual([{ photo: 'a', colour: null, style: 'D' }]);
  });
  it('makes the same photo number as the ERP', () => {
    expect(sameId('abc')).toBe('4664cddf-ca21-8a49-a716-3fce9b53c858');
    expect(sameId('abc')).not.toBe(sameId('abd'));
  });
  it('keeps a photo address for a few hours, then takes the new one', () => {
    const held = new Map(), a = doc([item()], [photo({ url: 'https://x/1' })]), b = doc([item()], [photo({ url: 'https://x/2' })]);
    expect(steady(a, held, 0).photos[0].url).toBe('https://x/1');
    expect(steady(b, held, 1000).photos[0].url).toBe('https://x/1');
    expect(steady(b, held, 6 * 3600_000).photos[0].url).toBe('https://x/2');
  });
});
