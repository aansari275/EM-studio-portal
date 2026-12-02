import { arrayRemove, arrayUnion, doc, setDoc, updateDoc } from 'firebase/firestore';
import { db, invalidateShowroomCache, type ShowroomProduct } from './firebase';

/**
 * Tags on library records.
 *
 * Only the `tags` field is ever written, and only with arrayUnion /
 * arrayRemove: a tag added here can never wipe a tag someone else added a
 * second earlier, and no other field changes (no updatedAt either, so the
 * write is exactly "this tag on, this tag off"). `em:` ids are em_products
 * documents (id after the prefix), the rest are showroom_products.
 *
 * `config/tags.tags` is the list of tags in use, for chips and autocomplete.
 * It only ever grows (arrayUnion), so removing a tag from one rug never hides
 * it from the list while other rugs still carry it.
 */
const refFor = (id: string) =>
  id.startsWith('em:') ? doc(db, 'em_products', id.slice(3)) : doc(db, 'showroom_products', id);

export const MAX_TAG = 40;

export function cleanTag(t: string): string {
  return t.replace(/\s+/g, ' ').trim().slice(0, MAX_TAG);
}

async function remember(tag: string) {
  await setDoc(doc(db, 'config', 'tags'), { tags: arrayUnion(tag) }, { merge: true });
}

export async function addTag(p: ShowroomProduct, tag: string): Promise<ShowroomProduct> {
  const t = cleanTag(tag);
  if (!t) throw new Error('Type a tag first.');
  await updateDoc(refFor(p.id), { tags: arrayUnion(t) });
  invalidateShowroomCache();
  await remember(t).catch(() => {});
  const tags = p.tags || [];
  return { ...p, tags: tags.includes(t) ? tags : [...tags, t] };
}

export async function removeTag(p: ShowroomProduct, tag: string): Promise<ShowroomProduct> {
  await updateDoc(refFor(p.id), { tags: arrayRemove(tag) });
  invalidateShowroomCache();
  return { ...p, tags: (p.tags || []).filter((x) => x !== tag) };
}

/**
 * One tag on many records, four writes at a time. Each record is its own
 * write, so one missing record does not stop the rest; the ones that failed
 * are returned by id.
 */
export async function addTagToMany(
  products: ShowroomProduct[],
  tag: string,
  onProgress?: (done: number, total: number) => void
): Promise<{ done: ShowroomProduct[]; failed: string[] }> {
  const t = cleanTag(tag);
  if (!t) throw new Error('Type a tag first.');
  const done: ShowroomProduct[] = [];
  const failed: string[] = [];
  let next = 0;
  let count = 0;
  async function worker() {
    while (next < products.length) {
      const p = products[next++];
      try {
        await updateDoc(refFor(p.id), { tags: arrayUnion(t) });
        const tags = p.tags || [];
        done.push({ ...p, tags: tags.includes(t) ? tags : [...tags, t] });
      } catch {
        failed.push(p.id);
      }
      onProgress?.(++count, products.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, products.length) }, worker));
  invalidateShowroomCache();
  await remember(t).catch(() => {});
  return { done, failed };
}
