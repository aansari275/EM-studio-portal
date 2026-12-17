/**
 * Pure helpers for editing a buyer link after it was made (no Firestore here,
 * so they can be unit tested). The item type is repeated structurally so this
 * file does not pull in Firebase.
 */

export interface EditItem {
  styleNumber: string;
  displayName: string;
  image: string;
  construction?: string;
  materials?: string;
  color?: string;
  size?: string;
}

const OPTIONAL = ['construction', 'materials', 'color', 'size'] as const;

/** Same rug twice in one link is a mistake: same style number and same photo. */
export const itemKey = (it: Pick<EditItem, 'styleNumber' | 'image'>) =>
  `${(it.styleNumber || '').toUpperCase().trim()}|${it.image}`;

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const out = items.slice();
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it);
  return out;
}

/** Add at the end, leaving out anything already in the link or without a photo. */
export function addItems<T extends EditItem>(items: T[], add: T[]): T[] {
  const seen = new Set(items.map(itemKey));
  const out = items.slice();
  for (const it of add) {
    if (!it.image || seen.has(itemKey(it))) continue;
    seen.add(itemKey(it));
    out.push(it);
  }
  return out;
}

/**
 * What is written: trimmed text, empty optional fields dropped (Firestore
 * rejects undefined), and a name that is never blank on the buyer page.
 */
export function cleanItems(items: EditItem[]): EditItem[] {
  return items.map((it) => {
    const styleNumber = (it.styleNumber || '').trim();
    const out: EditItem = {
      styleNumber,
      displayName: (it.displayName || '').trim() || styleNumber || 'Untitled',
      image: it.image,
    };
    for (const k of OPTIONAL) {
      const v = (it[k] || '').trim();
      if (v) out[k] = v;
    }
    return out;
  });
}

export const sameItems = (a: EditItem[], b: EditItem[]) =>
  JSON.stringify(cleanItems(a)) === JSON.stringify(cleanItems(b));
