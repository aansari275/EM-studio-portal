import { describe, expect, it } from 'vitest';

import { lastAdded, sortEntries } from './studioEntrySort';

const entry = (id: string, date: string, createdAt: string, uploads: string[] = []
) => ({
  id, date, createdAt, photos: uploads.map((u, i) => ({ url: `${id}${i}`, path: '', name: '', width: 1, height: 1, uploadedAt: u })),
});

describe('studio entries order', () => {
  it('puts the newest upload on top, whatever date is typed on the entry', () => {
    const old = entry('old', '2026-12-19', '2026-12-01T10:00:00.000Z');
    const backdated = entry('backdated', '2026-11-02', '2026-12-20T08:00:00.000Z');
    const topped = entry('topped', '2026-10-01', '2026-11-01T10:00:00.000Z', ['2026-12-20T09:00:00.000Z']);
    expect(sortEntries([old, backdated, topped]).map((e) => e.id)).toEqual(['topped', 'backdated', 'old']);
    expect(lastAdded(topped)).toBe('2026-12-20T09:00:00.000Z');
  });
  it('falls back to the later date when nothing tells them apart', () => {
    const a = entry('a', '2026-12-01', '');
    const b = entry('b', '2026-12-05', '');
    expect(sortEntries([a, b]).map((e) => e.id)).toEqual(['b', 'a']);
  });
});
