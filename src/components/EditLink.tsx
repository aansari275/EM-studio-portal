import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, Plus, Search, Trash2, X } from 'lucide-react';
import {
  EXPIRY_CHOICES, isExpired, toItem, updateCatalog, type Catalog, type CatalogItem,
} from '../lib/catalogs';
import { addItems, itemKey, moveItem, sameItems } from '../lib/catalogEdit';
import { searchLibraryPage } from '../lib/library';
import { currentUserEmail } from '../lib/auth';
import { heroImage, thumb } from '../lib/img';
import { useTabActive, useUnsavedWork } from '../lib/tabContext';
import { ConfirmDialog } from './ConfirmDialog';
import { ProfilePicker } from './ProfilePicker';
import { useCompanyProfiles } from '../lib/useCompanyProfiles';
import { forLink, type ProfileKey } from '../lib/companyProfiles';

/**
 * Edit a buyer link that is already out: rename it, change what each rug says,
 * reorder, remove, and add more rugs from the library. The address does not
 * change, so the buyer sees the new selection the next time they open it.
 *
 * Saved with a button, not as she types: this page is what a buyer is looking
 * at, so a half typed name must never go live.
 */
export function EditLink({ catalog, onClose, onSaved }: {
  catalog: Catalog;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [buyer, setBuyer] = useState(catalog.buyer);
  const [items, setItems] = useState<CatalogItem[]>(catalog.items);
  /** -1 = leave the expiry as it is. */
  const [expiry, setExpiry] = useState(-1);
  const [profileKey, setProfileKey] = useState<string>(catalog.profile?.key || '');
  const profiles = useCompanyProfiles().data;
  const profileChanged = profileKey !== (catalog.profile?.key || '');
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const ids = useId();
  const panel = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLInputElement>(null);

  const dirty = buyer.trim() !== catalog.buyer.trim() || expiry !== -1 || profileChanged || !sameItems(items, catalog.items);
  useUnsavedWork(dirty ? 'This link has changes that are not saved.' : null);

  const close = () => (dirty && !saving ? setLeaving(true) : onClose());

  const tabActive = useTabActive();
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    first.current?.focus();
    return () => back?.focus?.();
  }, []);
  useEffect(() => {
    if (!tabActive || leaving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
      if (e.key === 'Tab' && panel.current) {
        const f = [...panel.current.querySelectorAll<HTMLElement>('input, button, select')]
          .filter((el) => !(el as HTMLInputElement).disabled && el.offsetParent !== null);
        if (!f.length) return;
        const a = f[0], z = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabActive, leaving, dirty, saving]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(t);
  }, [term]);
  const found = useQuery({
    queryKey: ['link-add-search', debounced],
    queryFn: () => searchLibraryPage(debounced, 0, 24).then((p) => p.items.filter((x) => heroImage(x)).slice(0, 12)),
    enabled: debounced.length >= 2,
    staleTime: 30_000,
  });
  const inLink = useMemo(() => new Set(items.map(itemKey)), [items]);

  const setField = (i: number, k: keyof CatalogItem, v: string) =>
    setItems((cur) => cur.map((it, n) => (n === i ? { ...it, [k]: v } : it)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !dirty) return;
    if (!buyer.trim()) return setError('Type who this is for.');
    if (!items.length) return setError('A link needs at least one rug. Delete the link instead.');
    setSaving(true); setError('');
    try {
      await updateCatalog(
        catalog.id,
        {
          buyer, items,
          expiresInDays: expiry === -1 ? undefined : expiry,
          // untouched = the link keeps the PDF it was sent with
          profile: profileChanged ? forLink(profiles?.[profileKey as ProfileKey]) : undefined,
        },
        currentUserEmail() || undefined,
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the link.');
      setSaving(false);
    }
  }

  const expiryNow = !catalog.expiresAt
    ? 'never expires'
    : `${isExpired(catalog) ? 'expired' : 'expires'} ${new Date(catalog.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const field = 'w-full min-w-0 rounded-sm border border-neutral-200 bg-white px-2 py-1.5 text-[13px] outline-none placeholder:text-neutral-300 focus:border-[#2F4C69]';
  const icon = 'grid h-9 w-9 shrink-0 place-items-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-30 disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2F4C69]';

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={close}>
      <form ref={panel} onSubmit={save} onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-labelledby={`${ids}-t`}
        className="flex max-h-[94dvh] w-full max-w-3xl flex-col rounded-t-md bg-white text-neutral-900 shadow-xl sm:rounded-md">
        <div className="flex items-center gap-3 border-b border-neutral-100 px-4 py-4 sm:px-5">
          <h2 id={`${ids}-t`} className="flex-1 font-serif text-[20px]">Edit link</h2>
          <button type="button" onClick={close} aria-label="Close" className={icon}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5 sm:px-5">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <label className="min-w-[200px] flex-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400">
              Who is this for
              <input ref={first} value={buyer} onChange={(e) => setBuyer(e.target.value)}
                className={field + ' mt-1 text-sm font-normal normal-case tracking-normal text-neutral-900'} />
            </label>
            <label className="text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400">
              Expiry
              <select value={expiry} onChange={(e) => setExpiry(Number(e.target.value))}
                className={field + ' mt-1 block text-sm font-normal normal-case tracking-normal text-neutral-900'}>
                <option value={-1}>Keep ({expiryNow})</option>
                {EXPIRY_CHOICES.map((c) => (
                  <option key={c.days} value={c.days}>{c.days ? `${c.label} from today` : 'Never'}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400">
              Company profile
              <ProfilePicker value={profileKey} onChange={setProfileKey} profiles={profiles}
                className={field + ' mt-1 block text-sm font-normal normal-case tracking-normal text-neutral-900'} />
            </label>
          </div>

          <section aria-labelledby={`${ids}-rugs`}>
            <h3 id={`${ids}-rugs`} className="text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400">
              {items.length} {items.length === 1 ? 'rug' : 'rugs'} in this link
            </h3>
            {!items.length && (
              <p className="py-6 text-[13px] text-neutral-400">No rugs left. Add one below.</p>
            )}
            <ul className="mt-2 divide-y divide-neutral-100 border-y border-neutral-100">
              {items.map((it, i) => (
                <li key={itemKey(it)} className="flex gap-3 py-3">
                  <img src={thumb(it.image, 200)} alt="" loading="lazy" decoding="async"
                    className="h-[76px] w-[61px] shrink-0 rounded-sm bg-white object-cover shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)]" />
                  <div className="grid min-w-0 flex-1 grid-cols-2 content-center items-start gap-2 sm:grid-cols-4">
                    <input aria-label={`Name of rug ${i + 1}`} placeholder="Name" value={it.displayName}
                      onChange={(e) => setField(i, 'displayName', e.target.value)} className={field + ' font-semibold'} />
                    <input aria-label={`Construction of rug ${i + 1}`} placeholder="Construction" value={it.construction || ''}
                      onChange={(e) => setField(i, 'construction', e.target.value)} className={field} />
                    <input aria-label={`Materials of rug ${i + 1}`} placeholder="Materials" value={it.materials || ''}
                      onChange={(e) => setField(i, 'materials', e.target.value)} className={field} />
                    <input aria-label={`Size of rug ${i + 1}`} placeholder="Size" value={it.size || ''}
                      onChange={(e) => setField(i, 'size', e.target.value)} className={field} />
                  </div>
                  <div className="flex shrink-0 flex-col sm:flex-row">
                    <button type="button" disabled={i === 0} aria-label={`Move ${it.displayName} up`}
                      onClick={() => setItems((cur) => moveItem(cur, i, i - 1))} className={icon}>
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button type="button" disabled={i === items.length - 1} aria-label={`Move ${it.displayName} down`}
                      onClick={() => setItems((cur) => moveItem(cur, i, i + 1))} className={icon}>
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button type="button" aria-label={`Remove ${it.displayName} from the link`}
                      onClick={() => setItems((cur) => cur.filter((_, n) => n !== i))}
                      className={icon + ' hover:!text-red-600'}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby={`${ids}-add`}>
            <h3 id={`${ids}-add`} className="text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400">Add rugs</h3>
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
              <input type="search" value={term} onChange={(e) => setTerm(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
                aria-label="Search the library" placeholder="Search the library by style number or name"
                className={field + ' py-2 pl-8 text-sm'} />
            </div>
            <div aria-live="polite">
              {debounced.length >= 2 && found.isLoading && <p className="py-4 text-[13px] text-neutral-400">Searching…</p>}
              {debounced.length >= 2 && found.isError && <p className="py-4 text-[13px] text-red-600">Search failed. Try again.</p>}
              {debounced.length >= 2 && found.data && !found.data.length && (
                <p className="py-4 text-[13px] text-neutral-400">No rug with a photo matches that.</p>
              )}
            </div>
            {debounced.length >= 2 && !!found.data?.length && (
              <ul className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-6">
                {found.data.map((p) => {
                  const item = toItem(p);
                  const added = inLink.has(itemKey(item));
                  return (
                    <li key={p.id}>
                      <button type="button" disabled={added} onClick={() => setItems((cur) => addItems(cur, [item]))}
                        aria-label={added ? `${item.displayName} is in the link` : `Add ${item.displayName}`}
                        className="group block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]">
                        <span className="relative block aspect-[4/5] overflow-hidden rounded-sm bg-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)]">
                          <img src={thumb(item.image, 300)} alt="" loading="lazy" decoding="async"
                            className={'h-full w-full object-cover ' + (added ? 'opacity-40' : '')} />
                          <span className={'absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full text-white ' +
                            (added ? 'bg-neutral-500' : 'bg-[#2F4C69] group-hover:bg-[#243b52]')}>
                            {added ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                          </span>
                        </span>
                        <span className="mt-1 block truncate text-[11.5px] text-neutral-600">{item.displayName}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-neutral-100 px-4 py-3.5 sm:px-5">
          <p role="alert" className="min-w-0 flex-1 text-[12.5px] text-red-600">{error}</p>
          <button type="button" onClick={close} className="px-2 py-2 text-[13px] text-neutral-500 hover:text-neutral-900">
            Cancel
          </button>
          <button type="submit" disabled={!dirty || saving}
            className="rounded-sm bg-[#2F4C69] px-[18px] py-2.5 text-[13px] font-semibold text-white disabled:opacity-50">
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>

      {leaving && (
        <div onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog title="Leave without saving?" message="The changes to this link will be lost."
            confirmLabel="Discard changes" cancelLabel="Keep editing" danger
            onConfirm={onClose} onCancel={() => setLeaving(false)} />
        </div>
      )}
    </div>
  );
}
