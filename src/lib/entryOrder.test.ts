import { describe, expect, it } from 'vitest';
import { groupByCustomer, sortEntries } from './entryOrder';
import type { StudioEntry } from './studioEntries';

const entry = (id: string, customerName: string, date: string, createdAt: string) =>
  ({ id, customerName, date, createdAt }) as StudioEntry;

describe('entry order', () => {
  const list = [
    entry('old', 'Alpha', '2026-12-01', '2026-12-01T08:00:00.000Z'),
    entry('backdated', 'Beta', '2024-02-18', '2026-12-19T06:39:11.000Z'),
    entry('middle', 'alpha ', '2026-07-21', '2026-12-10T06:46:52.000Z'),
  ];

  it('puts the latest added first, even with an old date on it', () => {
    expect(sortEntries(list).map((e) => e.id)).toEqual(['backdated', 'middle', 'old']);
    expect(list[0].id).toBe('old'); // the input is not changed
  });

  it('puts the customer with the latest added entry first, one group per customer', () => {
    expect(groupByCustomer(sortEntries(list)).map((g) => g.map((e) => e.id))).toEqual([['backdated'], ['middle', 'old']]);
  });

  it('breaks a tie on the added time by the date on the entry', () => {
    const at = '2026-12-19T06:00:00.000Z';
    expect(sortEntries([entry('a', 'X', '2026-01-01', at), entry('b', 'X', '2026-05-01', at)]).map((e) => e.id)).toEqual(['b', 'a']);
  });
});
