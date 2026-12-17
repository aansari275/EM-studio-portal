import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, FileText } from 'lucide-react';
import { saveBlob } from '../lib/download';
import { PROFILE_DOWNLOAD_NAME } from '../lib/companyProfiles';
import { useQuery } from '@tanstack/react-query';
import { getCatalog, isExpired, recordCatalogView } from '../lib/catalogs';
import { thumb } from '../lib/img';

/**
 * The page a buyer opens. Public, no sign-in.
 *
 * Reads only the frozen catalog document, never the product collection, so a
 * shared link cannot leak the wider library and cannot change after sending.
 * The only thing written back is an open count and when it was last opened,
 * so the studio can see a link was looked at. Nothing about the buyer is kept.
 */
export function CatalogView() {
  const { id = '' } = useParams();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['catalog', id],
    queryFn: () => getCatalog(id),
    retry: false,
  });
  const expired = !!data && isExpired(data);

  useEffect(() => {
    // An expired link is not a view of the rugs, so it is not counted.
    if (data && !expired) recordCatalogView(data.id).catch(() => {});
  }, [data, expired]);

  if (isLoading) {
    return <Centered>Loading…</Centered>;
  }
  if (isError || !data) {
    return (
      <Centered>
        <p className="font-serif text-2xl text-neutral-900">Eastern Mills</p>
        <p className="mt-2 text-sm text-neutral-500">
          This selection is no longer available. Please ask for a fresh link.
        </p>
      </Centered>
    );
  }

  if (expired) {
    return (
      <Centered>
        <p className="font-serif text-2xl text-neutral-900">Eastern Mills</p>
        <p className="mt-2 text-sm text-neutral-500">
          This link has expired. Please ask Eastern Mills for a fresh one.
        </p>
      </Centered>
    );
  }

  const when = data.createdAt
    ? new Date(data.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : '';

  return (
    <div className="min-h-screen bg-white text-neutral-900">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5 border-b border-neutral-100 px-4 pb-9 pt-14 sm:px-8">
        <div>
          <h1 className="font-serif text-[clamp(24px,3vw,32px)] font-normal">{data.title}</h1>
          <p className="mt-1.5 text-[13.5px] text-neutral-500">
            {data.buyer ? `Selection for ${data.buyer}` : 'Selection'}
            {when ? ` · ${when}` : ''}
          </p>
        </div>
        {data.profile && <ProfileLinks url={data.profile.url} />}
      </header>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-x-6 gap-y-9 p-4 sm:p-8">
        {data.items.map((it, i) => (
          <figure key={`${it.styleNumber}-${i}`} className="m-0">
            <div className="aspect-[4/5] overflow-hidden rounded-sm bg-neutral-100 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.05)]">
              {/* The first row is what the buyer sees on opening, so it must not
                  wait on an intersection check. Everything below stays lazy. */}
              <img
                src={thumb(it.image, 700)}
                alt={it.displayName}
                loading={i < 4 ? 'eager' : 'lazy'}
                fetchPriority={i < 4 ? 'high' : 'auto'}
                decoding="async"
                // a cutout (transparent PNG) sits on white, not on the grey placeholder
                className="h-full w-full bg-white object-cover"
              />
            </div>
            <figcaption className="pt-3">
              <div className="text-sm font-semibold leading-tight">{it.displayName}</div>
              <div className="mt-0.5 text-xs text-neutral-500">
                {it.construction}
                {it.construction && it.materials ? <br /> : null}
                {it.materials}
                {it.size ? <><br />{it.size}</> : null}
              </div>
            </figcaption>
          </figure>
        ))}
      </div>

      <footer className="flex flex-wrap justify-between gap-3 border-t border-neutral-100 px-8 pb-9 pt-7 text-[12.5px] text-neutral-400">
        <span>Eastern Mills Pvt. Ltd. · Bhadohi, India</span>
        <a href="mailto:abdulansari@easternmills.com" className="hover:text-neutral-700">
          abdulansari@easternmills.com
        </a>
      </footer>
    </div>
  );
}

/**
 * The company profile sent with the link. View opens the PDF in a new tab (the
 * browser's own viewer, which also works on a phone); Download saves it. The
 * buyer is never told which version of the profile this is.
 */
function ProfileLinks({ url }: { url: string }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      saveBlob(await res.blob(), PROFILE_DOWNLOAD_NAME);
    } catch {
      // could not fetch it as a file: opening it still lets them save it
      window.open(url, '_blank', 'noopener');
    } finally {
      setBusy(false);
    }
  }

  const btn = 'inline-flex min-h-10 items-center gap-2 rounded-sm border px-4 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]';
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Company profile">
      <span className="mr-1 text-[12px] uppercase tracking-[0.1em] text-neutral-400">Company profile</span>
      <a href={url} target="_blank" rel="noreferrer"
        className={btn + ' border-[#2F4C69] bg-[#2F4C69] text-white hover:bg-[#243b52]'}>
        <FileText className="h-4 w-4" aria-hidden="true" />
        View
      </a>
      <button type="button" onClick={download} disabled={busy}
        className={btn + ' border-neutral-300 text-neutral-900 hover:border-neutral-500 disabled:opacity-60'}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {busy ? 'Downloading…' : 'Download'}
      </button>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 text-center">
      <div>{children}</div>
    </div>
  );
}
