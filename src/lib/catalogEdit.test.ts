import { describe, it, expect } from 'vitest';
import { addItems, cleanItems, moveItem, sameItems, type EditItem } from './catalogEdit';

const rug = (n: string, extra: Partial<EditItem> = {}): EditItem => ({
  styleNumber: n, displayName: n, image: `https://x/${n}.jpg`, ...extra,
});

describe('moveItem', () => {
  it('moves one place and leaves the input alone', () => {
    const a = [rug('A'), rug('B'), rug('C')];
    expect(moveItem(a, 2, 0).map((r) => r.styleNumber)).toEqual(['C', 'A', 'B']);
    expect(a.map((r) => r.styleNumber)).toEqual(['A', 'B', 'C']);
  });
  it('ignores a move off either end', () => {
    const a = [rug('A'), rug('B')];
    expect(moveItem(a, 0, -1)).toBe(a);
    expect(moveItem(a, 1, 2)).toBe(a);
  });
});

describe('addItems', () => {
  it('adds at the end and skips what is already there', () => {
    const out = addItems([rug('A')], [rug('a ', { image: 'https://x/A.jpg' }), rug('B'), rug('B')]);
    expect(out.map((r) => r.styleNumber)).toEqual(['A', 'B']);
  });
  it('skips a rug with no photo', () => {
    expect(addItems([], [rug('A', { image: '' })])).toEqual([]);
  });
  it('keeps the same style with a different photo', () => {
    expect(addItems([rug('A')], [rug('A', { image: 'https://x/other.jpg' })])).toHaveLength(2);
  });
});

describe('cleanItems', () => {
  it('trims, drops empty optional fields and never leaves a blank name', () => {
    const [out] = cleanItems([rug('EM-1', { displayName: '  ', construction: ' Hand tufted ', materials: '', size: '  ' })]);
    expect(out).toEqual({ styleNumber: 'EM-1', displayName: 'EM-1', image: 'https://x/EM-1.jpg', construction: 'Hand tufted' });
    expect('materials' in out).toBe(false);
  });
});

describe('sameItems', () => {
  it('treats whitespace only edits as no change', () => {
    expect(sameItems([rug('A')], [rug('A', { displayName: 'A ', size: ' ' })])).toBe(true);
  });
  it('sees a reorder and a text change', () => {
    expect(sameItems([rug('A'), rug('B')], [rug('B'), rug('A')])).toBe(false);
    expect(sameItems([rug('A')], [rug('A', { size: '8x10' })])).toBe(false);
  });
});
