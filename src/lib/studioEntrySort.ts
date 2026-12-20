/** Order of Custom Rugs and Sample Dispatch entries. Pure, so it is unit tested. */

interface Sortable {
  date: string;
  createdAt: string;
  photos: { uploadedAt?: string }[];
}

/**
 * When an entry last got something new: created, or a photo added to it.
 * Editing the note or the date does not count, so the list does not jump
 * while she types.
 */
export function lastAdded(e: Sortable): string {
  let t = e.createdAt || '';
  for (const p of e.photos) if (p.uploadedAt && p.uploadedAt > t) t = p.uploadedAt;
  return t;
}

/**
 * Newest uploads on top (Abdul, 20 Dec 2026): the entry created or given a
 * photo last comes first, whatever date is typed on it. Ties: later date.
 */
export function sortEntries<T extends Sortable>(list: T[]): T[] {
  return [...list].sort((a, b) => lastAdded(b).localeCompare(lastAdded(a)) || b.date.localeCompare(a.date));
}
