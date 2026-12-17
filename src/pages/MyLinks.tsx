import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listCatalogs, deleteCatalog, catalogUrl, isExpired, relativeDay, type Catalog,
} from '../lib/catalogs';
import { EditLink } from '../components/EditLink';
import { FileText, Film } from 'lucide-react';
import { useCompanyProfiles } from '../lib/useCompanyProfiles';
import {
  PROFILE_KINDS, filmFileProblem, profileFileProblem, profileLabel, uploadCompanyFilm, uploadCompanyProfile, type ProfileKey,
} from '../lib/companyProfiles';
import { currentUserEmail } from '../lib/auth';

export function MyLinks() {
  const [params] = useSearchParams();
  const justMade = params.get('new');
  const qc = useQueryClient();
  const { data: catalogs = [], isLoading } = useQuery({
    queryKey: ['catalogs'],
    queryFn: () => listCatalogs(50),
    // Open counts change while she is elsewhere; refresh on coming back.
    staleTime: 0,
  });

  return (
    <div className="min-h-full bg-white pb-16 text-neutral-900">
      <div className="mx-auto w-full max-w-[900px] px-4 sm:px-7">
        <h1 className="mt-8 font-serif text-[26px] font-normal">My links</h1>
        <p className="mt-1 text-sm text-neutral-500">Every selection you have sent to a buyer.</p>

        {justMade && (
          <div className="mt-6 flex flex-wrap items-center gap-3 border-l-2 border-[#2F4C69] bg-neutral-50 px-4 py-3">
            <span className="text-[13.5px]">Link created and copied to your clipboard.</span>
            <code className="font-mono text-[12px] text-neutral-500">{catalogUrl(justMade)}</code>
          </div>
        )}

        <CompanyProfilesPanel />

        {isLoading ? (
          <p className="py-14 text-sm text-neutral-400">Loading…</p>
        ) : !catalogs.length ? (
          <p className="py-14 text-sm text-neutral-400">
            No links yet. Pick some rugs in the library and press Create link.
          </p>
        ) : (
          <ul className="mt-8 divide-y divide-neutral-100 border-t border-neutral-100">
            {catalogs.map((c) => (
              <Row key={c.id} catalog={c} onDeleted={() => qc.invalidateQueries({ queryKey: ['catalogs'] })} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * The two company profile PDFs. Uploaded once here, then picked with one click
 * when a link is made or edited. Replacing a PDF changes new links only.
 */
function CompanyProfilesPanel() {
  const qc = useQueryClient();
  const { data: profiles, isLoading, isError } = useCompanyProfiles();
  // which slot is uploading: "high-end" for its PDF, "high-end:film" for its film
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function upload(key: ProfileKey, file: File | undefined, film = false) {
    if (!file) return;
    const problem = film ? filmFileProblem(file) : profileFileProblem(file);
    if (problem) return setError(problem);
    setBusy(film ? `${key}:film` : key); setError('');
    try {
      if (film) await uploadCompanyFilm(key, file, currentUserEmail() || undefined);
      else await uploadCompanyProfile(key, file, currentUserEmail() || undefined);
      await qc.invalidateQueries({ queryKey: ['company-profiles'] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload the file.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="profiles-h" className="mt-8">
      <h2 id="profiles-h" className="text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400">
        Company profiles
      </h2>
      <p className="mt-1 text-[12.5px] text-neutral-500">
        Upload each PDF once. Then pick one when you create or edit a link, and the buyer can view or download it.
        A film is optional: if a profile has one, it goes on the link with the PDF.
      </p>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {PROFILE_KINDS.map((k) => {
          const p = profiles?.[k.key];
          return (
            <li key={k.key} className="rounded-sm border border-neutral-200">
             <div className="flex items-center gap-3 px-4 py-3">
              <FileText className={'h-5 w-5 shrink-0 ' + (p ? 'text-[#2F4C69]' : 'text-neutral-300')} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold leading-tight">{k.label}</div>
                <div className="truncate text-[12px] text-neutral-400">
                  {isLoading ? 'Loading…' : isError ? 'Could not load' : p
                    ? `${p.fileName} · ${(p.size / 1048576).toFixed(1)} MB${p.updatedAt ? ` · ${relativeDay(p.updatedAt)}` : ''}`
                    : 'No PDF yet'}
                </div>
              </div>
              {p && (
                <a href={p.url} target="_blank" rel="noreferrer" className="text-[13px] text-neutral-500 hover:text-neutral-900">
                  View
                </a>
              )}
              <label className={'cursor-pointer text-[13px] font-semibold text-[#2F4C69] hover:underline focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#2F4C69] ' +
                (busy ? 'pointer-events-none opacity-60' : '')}>
                {busy === k.key ? 'Uploading…' : p ? 'Replace' : 'Upload PDF'}
                <input type="file" accept="application/pdf,.pdf" className="sr-only" disabled={!!busy}
                  aria-label={`${p ? 'Replace' : 'Upload'} the PDF for ${k.label}`}
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(k.key, f); }} />
              </label>
             </div>
             {/* The film sits under its PDF: it only makes sense once there is a profile to go with. */}
             {p && (
              <div className="flex items-center gap-3 border-t border-neutral-100 px-4 py-2.5">
                <Film className={'h-5 w-5 shrink-0 ' + (p.film ? 'text-[#2F4C69]' : 'text-neutral-300')} aria-hidden="true" />
                <div className="min-w-0 flex-1 truncate text-[12px] text-neutral-400">
                  {p.film
                    ? `${p.film.fileName} · ${(p.film.size / 1048576).toFixed(1)} MB${p.film.updatedAt ? ` · ${relativeDay(p.film.updatedAt)}` : ''}`
                    : 'No film yet'}
                </div>
                {p.film && (
                  <a href={p.film.url} target="_blank" rel="noreferrer" className="text-[13px] text-neutral-500 hover:text-neutral-900">
                    View
                  </a>
                )}
                <label className={'cursor-pointer text-[13px] font-semibold text-[#2F4C69] hover:underline focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#2F4C69] ' +
                  (busy ? 'pointer-events-none opacity-60' : '')}>
                  {busy === `${k.key}:film` ? 'Uploading…' : p.film ? 'Replace' : 'Upload film'}
                  <input type="file" accept="video/mp4,.mp4" className="sr-only" disabled={!!busy}
                    aria-label={`${p.film ? 'Replace' : 'Upload'} the film for ${k.label}`}
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(k.key, f, true); }} />
                </label>
              </div>
             )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-[12.5px] text-red-600">{error}</p>}
    </section>
  );
}

function Row({ catalog, onDeleted }: { catalog: Catalog; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const url = catalogUrl(catalog.id);
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const when = catalog.createdAt ? day(catalog.createdAt) : '';
  const expired = isExpired(catalog);
  const opened = !catalog.views
    ? 'Not opened yet'
    : `Opened ${catalog.views === 1 ? 'once' : `${catalog.views} times`}` +
      (catalog.lastViewedAt ? `, last ${relativeDay(catalog.lastViewedAt)}` : '');

  async function copy() {
    await navigator.clipboard.writeText(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <li className="flex flex-wrap items-center gap-3 py-4">
      <div className="min-w-[180px] flex-1">
        <div className="flex items-center gap-2 text-sm font-semibold">
          {catalog.buyer || 'Untitled'}
          {expired && (
            <span className="rounded-sm bg-[#98671A]/10 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#98671A]">
              Expired
            </span>
          )}
        </div>
        <div className="text-[12px] text-neutral-400">
          {catalog.items.length} {catalog.items.length === 1 ? 'rug' : 'rugs'}
          {when ? ` · ${when}` : ''}
          {catalog.updatedAt ? ` · Edited ${relativeDay(catalog.updatedAt)}` : ''}
          {catalog.profile ? ` · Profile: ${profileLabel(catalog.profile.key)}${catalog.profile.filmUrl ? ' with film' : ''}` : ''}
          {catalog.expiresAt ? ` · ${expired ? 'Expired' : 'Expires'} ${day(catalog.expiresAt)}` : ''}
        </div>
        <div className={'text-[12px] ' + (catalog.views ? 'text-neutral-500' : 'text-neutral-400')}>{opened}</div>
      </div>
      <a href={url} target="_blank" rel="noreferrer" className="text-[13px] text-neutral-500 hover:text-neutral-900">
        Open
      </a>
      <button onClick={() => setEditing(true)} className="text-[13px] font-semibold text-[#2F4C69] hover:underline">
        Edit
      </button>
      {editing && (
        <EditLink catalog={catalog} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); onDeleted(); }} />
      )}
      <button onClick={copy} className="text-[13px] text-neutral-500 hover:text-neutral-900">
        {copied ? 'Copied' : 'Copy link'}
      </button>
      {confirming ? (
        <>
          <button
            onClick={async () => { await deleteCatalog(catalog.id); onDeleted(); }}
            className="text-[13px] font-semibold text-red-600"
          >
            Delete for good
          </button>
          <button onClick={() => setConfirming(false)} className="text-[13px] text-neutral-500">
            Keep
          </button>
        </>
      ) : (
        <button onClick={() => setConfirming(true)} className="text-[13px] text-neutral-400 hover:text-red-600">
          Delete
        </button>
      )}
    </li>
  );
}
