import { useId, useState } from 'react';
import { Plus, Tag, X } from 'lucide-react';
import type { ShowroomProduct } from '../lib/firebase';
import { addTag, removeTag, MAX_TAG } from '../lib/tags';
import { canonicalTag } from '../lib/libraryFacets';

/** Small tag chips under a card. */
export function TagChips({ tags, max = 3 }: { tags?: string[]; max?: number }) {
  if (!tags?.length) return null;
  const shown = tags.slice(0, max);
  return (
    <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Tags">
      {shown.map((t) => (
        <li key={t} className="rounded-full bg-[#2F4C69]/[0.08] px-2 py-0.5 text-[10.5px] leading-tight text-[#2F4C69]">{t}</li>
      ))}
      {tags.length > max && (
        <li className="px-1 py-0.5 text-[10.5px] text-neutral-400" title={tags.slice(max).join(', ')}>+{tags.length - max} more</li>
      )}
    </ul>
  );
}

/** A text box that suggests the tags already in use (native datalist: keyboard and phones handle it). */
export function TagInput({ value, onChange, onEnter, known, label, autoFocus, className = '' }: {
  value: string; onChange: (v: string) => void; onEnter: () => void; known: string[];
  label: string; autoFocus?: boolean; className?: string;
}) {
  const listId = useId();
  return (
    <>
      <input
        aria-label={label}
        list={listId}
        value={value}
        autoFocus={autoFocus}
        maxLength={MAX_TAG}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }}
        placeholder="Add a tag"
        className={'min-h-10 border-b border-neutral-300 bg-transparent px-1 text-[14px] outline-none placeholder:text-neutral-400 focus:border-[#2F4C69] ' + className}
      />
      <datalist id={listId}>
        {known.map((t) => <option key={t} value={t} />)}
      </datalist>
    </>
  );
}

/**
 * Tags on the product preview: every tag with a remove button, and a box to
 * add one. A typed tag takes the spelling already in use ("punja" becomes
 * "Punja"), so the list does not split into near duplicates.
 */
export function TagEditor({ product, known, onChanged }: {
  product: ShowroomProduct; known: string[]; onChanged: (p: ShowroomProduct, tag: string) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const tags = product.tags || [];

  async function add() {
    const t = canonicalTag(text, known);
    if (!t) return;
    if (tags.includes(t)) { setText(''); setSaid(`Already tagged ${t}.`); return; }
    setBusy(t); setError('');
    try {
      onChanged(await addTag(product, t), t);
      setText(''); setSaid(`Tagged ${t}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the tag.');
    } finally { setBusy(null); }
  }

  async function remove(t: string) {
    setBusy(t); setError('');
    try { onChanged(await removeTag(product, t), t); setSaid(`Removed ${t}.`); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not remove the tag.'); }
    finally { setBusy(null); }
  }

  return (
    <section className="mt-5" aria-labelledby={`tags-${product.id}`}>
      <h3 id={`tags-${product.id}`} className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-400">
        <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Tags
      </h3>
      {tags.length ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <li key={t} className="flex items-center rounded-full bg-[#2F4C69]/[0.08] pl-3 text-[12.5px] text-[#2F4C69]">
              {t}
              <button type="button" onClick={() => remove(t)} disabled={busy !== null}
                aria-label={`Remove tag ${t}`}
                className="ml-0.5 grid h-8 w-8 place-items-center rounded-full hover:bg-[#2F4C69]/15 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[12.5px] text-neutral-400">No tags yet.</p>
      )}
      <div className="mt-2 flex items-center gap-2">
        <TagInput value={text} onChange={setText} onEnter={add} known={known.filter((k) => !tags.includes(k))}
          label={`Add a tag to ${product.displayName}`} className="w-full max-w-[240px]" />
        <button type="button" onClick={add} disabled={busy !== null || !text.trim()}
          className="flex min-h-10 items-center gap-1 rounded-sm border border-neutral-200 px-3 text-[13px] font-semibold hover:border-neutral-400 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {busy && busy === canonicalTag(text, known) ? 'Adding…' : 'Add'}
        </button>
      </div>
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      {error && <p role="alert" className="mt-1.5 text-[12.5px] text-red-600">{error}</p>}
    </section>
  );
}
