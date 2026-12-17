import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, FileText, Maximize2, Play, X } from 'lucide-react';
import { saveBlob } from '../lib/download';
import { PROFILE_DOWNLOAD_NAME } from '../lib/companyProfiles';
import { useQuery } from '@tanstack/react-query';
import { getCatalog, isExpired, recordCatalogView } from '../lib/catalogs';
import { thumb } from '../lib/img';

// The PDF renderer is only fetched when a buyer opens the preview.
const PdfPages = lazy(() => import('../components/PdfPages'));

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
        {data.profile && (
          <div className="flex flex-wrap items-center gap-2">
            {data.profile.filmUrl && <FilmLink url={data.profile.filmUrl} />}
            <ProfileLinks url={data.profile.url} />
          </div>
        )}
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
 * The company profile sent with the link. One button: it opens the PDF as a
 * preview over the page, with a download icon in the corner for a buyer who
 * wants to keep it. The buyer is never told which version of the profile this is.
 *
 * A native <dialog> gives the focus trap, Escape to close and the backdrop for
 * free. The pages are drawn by PdfPages, not an iframe, because phone browsers
 * cannot be relied on to show a PDF inside a page. "Open full screen" still
 * hands the file to the device's own viewer for anyone who prefers that.
 */
function ProfileLinks({ url }: { url: string }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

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

  const icon = 'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-sm text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]';
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex min-h-10 items-center gap-2 rounded-sm border border-[#2F4C69] bg-[#2F4C69] px-4 text-[13px] font-semibold text-white hover:bg-[#243b52] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]">
        <FileText className="h-4 w-4" aria-hidden="true" />
        Company profile
      </button>

      <dialog ref={ref} aria-labelledby="profile-title"
        onClose={() => setOpen(false)}
        // a click on the dimmed area around the sheet closes it
        onClick={(e) => { if (e.target === ref.current) setOpen(false); }}
        className="m-auto h-[94dvh] max-h-none w-[min(1200px,100vw)] max-w-none overflow-hidden bg-white p-0 shadow-2xl backdrop:bg-black/60 sm:w-[min(1200px,94vw)] sm:rounded-sm">
        {open && (
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-1 border-b border-neutral-200 py-1.5 pl-4 pr-1.5">
              <h2 id="profile-title" className="mr-auto truncate font-serif text-[17px] font-normal text-neutral-900">
                Company profile
              </h2>
              <a href={url} target="_blank" rel="noreferrer" className={icon} aria-label="Open full screen" title="Open full screen">
                <Maximize2 className="h-[18px] w-[18px]" aria-hidden="true" />
              </a>
              <button type="button" onClick={download} disabled={busy} className={icon}
                aria-label={busy ? 'Downloading' : 'Download'} title="Download">
                <Download className={'h-[18px] w-[18px]' + (busy ? ' animate-pulse' : '')} aria-hidden="true" />
              </button>
              <button type="button" onClick={() => setOpen(false)} className={icon} aria-label="Close" title="Close">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <Suspense fallback={<p role="status" className="py-16 text-center text-sm text-neutral-500">Loading the preview…</p>}>
                <PdfPages key={url} url={url} />
              </Suspense>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

/**
 * The short film that goes with the company profile. Same idea as the PDF: one
 * button, and it plays over the page. The player is only on the page while the
 * sheet is open, so closing it stops the sound, and nothing is downloaded until
 * the buyer asks to watch.
 */
function FilmLink({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex min-h-10 items-center gap-2 rounded-sm border border-neutral-300 px-4 text-[13px] font-semibold text-neutral-900 hover:border-neutral-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]">
        <Play className="h-4 w-4" aria-hidden="true" />
        Watch the film
      </button>

      <dialog ref={ref} aria-label="Eastern Mills film"
        onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === ref.current) setOpen(false); }}
        className="m-auto w-[min(1200px,100vw)] max-w-none overflow-visible bg-transparent p-0 backdrop:bg-black/80 sm:w-[min(1200px,94vw)]">
        {open && (
          <div className="relative">
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" title="Close"
              className="absolute -top-11 right-1 inline-flex h-10 w-10 items-center justify-center rounded-sm text-white hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            {/* The frame keeps the film's own 16 by 9 shape at any width, so it is never stretched. */}
            <video src={url} controls autoPlay playsInline preload="metadata"
              className="block aspect-video max-h-[82dvh] w-full bg-black object-contain" />
          </div>
        )}
      </dialog>
    </>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 text-center">
      <div>{children}</div>
    </div>
  );
}
