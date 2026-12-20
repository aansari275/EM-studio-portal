import type { StudioEntry } from './studioEntries';

/**
 * Order of the Custom Rugs and Sample Dispatch lists (owner, 20 Dec 2026):
 * latest added first. The date typed on an entry is the date of the rug or
 * dispatch, often months back, so it only breaks ties.
 */
export function sortEntries(list: StudioEntry[]): StudioEntry[] {
  return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.date.localeCompare(a.date));
}

/** Entries by customer, the customer with the latest added entry first. Expects `sortEntries` order. */
export function groupByCustomer(entries: StudioEntry[]): StudioEntry[][] {
  const by = new Map<string, StudioEntry[]>();
  for (const e of entries) {
    const k = e.customerName.trim().toLowerCase();
    const group = by.get(k);
    if (group) group.push(e); else by.set(k, [e]);
  }
  // A Map keeps first-seen order, and the first seen entry of a group is its latest
  return [...by.values()];
}
