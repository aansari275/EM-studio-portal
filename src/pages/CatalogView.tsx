import { asset } from '../lib/asset';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, FileText, Maximize2, Play, X } from 'lucide-react';
import { saveBlob } from '../lib/download';
import { PROFILE_DOWNLOAD_NAME, type CatalogProfile } from '../lib/companyProfiles';
import { useQuery } from '@tanstack/react-query';
import { getCatalog, isExpired, recordCatalogView } from '../lib/catalogs';
import { thumb } from '../lib/img';
import { pageHeading } from '../lib/catalogHeading';

// The PDF renderer is only fetched for a profile that has no page pictures.
const PdfPages = lazy(() => import('../components/PdfPages'));

const WORDMARK = asset('/brand/em-wordmark.png');
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]';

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
        <Wordmark className="mx-auto h-7" />
        <p className="mt-4 text-sm text-neutral-500">
          This selection is no longer available. Please ask for a fresh link.
        </p>
      </Centered>
    );
  }

  if (expired) {
    return (
      <Centered>
        <Wordmark className="mx-auto h-7" />
        <p className="mt-4 text-sm text-neutral-500">
          This link has expired. Please ask Eastern Mills for a fresh one.
        </p>
      </Centered>
    );
  }

  const when = data.createdAt
    ? new Date(data.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : '';

  const heading = pageHeading(data.title, data.buyer);

  return (
    <div className="min-h-screen bg-white text-neutral-900">
      {/* The house colours and wordmark, so the page reads as Eastern Mills before anything else. */}
      <div className="bg-[#F5F3ED]">
        <div className="flex items-center justify-between gap-4 border-b border-[#B8AE9E]/40 px-4 py-5 sm:px-8">
          <Wordmark className="h-6 sm:h-7" />
          <span className="text-[10.5px] font-medium uppercase tracking-[0.22em] text-[#8B7355]">Bhadohi, India · Since 1947</span>
        </div>

        <header className="px-4 pb-9 pt-10 sm:px-8 sm:pt-12">
          <p className="text-[10.5px] font-medium uppercase tracking-[0.22em] text-[#8B7355]">{heading.label}</p>
          <h1 className="mt-2.5 font-serif text-[clamp(28px,4vw,44px)] font-normal leading-[1.08] text-[#3A3A3A]">{heading.title}</h1>
          {when && <p className="mt-2.5 text-[13px] text-[#7A6F5D]">{when}</p>}
        </header>

        {data.profile && <AboutCards profile={data.profile} />}
      </div>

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

      <footer className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-[#B8AE9E]/40 bg-[#F5F3ED] px-4 py-8 text-[12.5px] text-[#7A6F5D] sm:px-8">
        <div>
          <Wordmark className="h-5" />
          <p className="mt-2.5">Eastern Mills Pvt. Ltd. · Bhadohi, India</p>
        </div>
        <div className="flex flex-col gap-1 sm:items-end">
          <a href="https://www.easternmills.com" target="_blank" rel="noreferrer" className="hover:text-[#3A3A3A]">www.easternmills.com</a>
          <a href="mailto:abdulansari@easternmills.com" className="hover:text-[#3A3A3A]">abdulansari@easternmills.com</a>
        </div>
      </footer>
    </div>
  );
}

function Wordmark({ className = '' }: { className?: string }) {
  return <img src={WORDMARK} alt="Eastern Mills" width={720} height={143} className={`block w-auto ${className}`} />;
}

/**
 * The film and the company profile, shown as two picture cards above the rugs.
 * A picture with a play button is far more likely to be opened than a small
 * button in the corner. The buyer is never told which version of the profile this is.
 */
function AboutCards({ profile }: { profile: CatalogProfile }) {
  return (
    <section aria-label="About Eastern Mills" className="border-t border-[#B8AE9E]/40 px-4 pb-9 pt-7 sm:px-8">
      <p className="text-[10.5px] font-medium uppercase tracking-[0.22em] text-[#8B7355]">Get to know us</p>
      {profile.filmUrl ? (
        // The film is what we most want watched, so it gets the picture; the profile is a quiet line beside it.
        <div className="mt-4 flex flex-col gap-6 lg:flex-row lg:items-end lg:gap-10">
          <div className="w-full max-w-[640px]">
            <FilmCard url={profile.filmUrl} poster={profile.filmPosterUrl} teaser={profile.filmTeaserUrl} />
          </div>
          <ProfileCard profile={profile} quiet />
        </div>
      ) : (
        <div className="mt-4 max-w-[400px]">
          <ProfileCard profile={profile} />
        </div>
      )}
    </section>
  );
}

/** The shared look of a card: a 16 by 9 picture, a round badge in the middle, two lines of text under it. */
function Card({ onClick, picture, badge, title, note }: {
  onClick: () => void; picture: React.ReactNode; badge: React.ReactNode; title: string; note: string;
}) {
  return (
    <button type="button" onClick={onClick} className={`group block w-full rounded-sm text-left ${FOCUS}`}>
      <div className="relative aspect-video overflow-hidden rounded-sm bg-[#3A3A3A] shadow-[0_1px_2px_rgba(0,0,0,0.08),0_8px_24px_-12px_rgba(0,0,0,0.25)]">
        {picture}
        <span className="absolute inset-0 flex items-center justify-center bg-black/10 transition-colors group-hover:bg-black/25">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-[#3A3A3A] shadow-md transition-transform group-hover:scale-110 sm:h-14 sm:w-14">
            {badge}
          </span>
        </span>
      </div>
      <div className="mt-3 font-serif text-[17px] leading-tight text-[#3A3A3A] sm:text-[19px]">{title}</div>
      <div className="mt-1 text-[12px] text-[#7A6F5D] sm:text-[13px]">{note}</div>
    </button>
  );
}

const PICTURE = 'h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none';

function useDialog(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return ref;
}

/**
 * The company profile. The card opens it as a preview over the page, with a
 * download icon in the corner for a buyer who wants to keep it.
 *
 * A native <dialog> gives the focus trap, Escape to close and the backdrop for
 * free. When the profile was uploaded with page pictures the preview is just
 * those pictures, so the first page is there the moment the sheet opens. An
 * older profile without them is drawn by PdfPages (not an iframe: phone
 * browsers cannot be relied on to show a PDF inside a page). "Open full screen"
 * hands the file to the device's own viewer for anyone who prefers that.
 */
function ProfileCard({ profile, quiet = false }: { profile: CatalogProfile; quiet?: boolean }) {
  const { url, thumbUrl, pageUrls, pageRatio } = profile;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useDialog(open);

  // Fetch the first page quietly once the rugs have had their turn, so a click shows it at once.
  useEffect(() => {
    const first = pageUrls?.[0];
    if (!first) return;
    const t = window.setTimeout(() => { new Image().src = first; }, 1500);
    return () => window.clearTimeout(t);
  }, [pageUrls]);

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

  const icon = `inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-sm text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-60 ${FOCUS}`;
  const cover = thumbUrl || pageUrls?.[0];
  const note = pageUrls?.length ? `Who we are and how we make · ${pageUrls.length} pages` : 'Who we are and how we make';
  const small = `inline-flex min-h-10 items-center gap-2 rounded-sm border border-[#B8AE9E] px-3.5 text-[13px] font-medium text-[#3A3A3A] hover:border-[#7A6F5D] hover:bg-white/60 disabled:opacity-60 ${FOCUS}`;
  return (
    <>
      {quiet ? (
        // Beside the film: no picture, just the name and the two things a buyer does with it.
        <div className="w-full max-w-[340px] border-t border-[#B8AE9E]/50 pt-5 lg:border-l lg:border-t-0 lg:pb-1 lg:pl-9 lg:pt-0">
          <div className="flex items-center gap-2.5 text-[#3A3A3A]">
            <FileText className="h-5 w-5 shrink-0 text-[#8B7355]" aria-hidden="true" />
            <span className="font-serif text-[19px] leading-tight">Company profile</span>
          </div>
          <p className="mt-1.5 text-[13px] text-[#7A6F5D]">{note}</p>
          <div className="mt-3.5 flex flex-wrap gap-2">
            <button type="button" onClick={() => setOpen(true)} className={small}>View</button>
            <button type="button" onClick={download} disabled={busy} className={small}>
              <Download className={'h-4 w-4' + (busy ? ' animate-pulse' : '')} aria-hidden="true" />
              {busy ? 'Downloading' : 'Download'}
            </button>
          </div>
        </div>
      ) : (
        <Card onClick={() => setOpen(true)}
          picture={cover ? <img src={cover} alt="" decoding="async" className={PICTURE} /> : null}
          badge={<FileText className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />}
          title="Company profile"
          note={note} />
      )}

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
              {pageUrls?.length ? (
                <PagePictures urls={pageUrls} ratio={pageRatio} />
              ) : (
                <Suspense fallback={<p role="status" className="py-16 text-center text-sm text-neutral-500">Loading the preview…</p>}>
                  <PdfPages key={url} url={url} />
                </Suspense>
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

/**
 * The pages as plain pictures, one under the other. Each one holds its space
 * from the start (the page shape is known), so nothing jumps as they arrive,
 * and nothing is ever stretched. The first two load at once, the rest as the
 * buyer scrolls to them.
 */
function PagePictures({ urls, ratio }: { urls: string[]; ratio?: number }) {
  return (
    <div className="h-full overflow-y-auto overscroll-contain bg-neutral-200 px-2 py-3 sm:px-6 sm:py-6">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-2 sm:gap-4">
        {urls.map((u, i) => (
          <img key={u} src={u} alt={`Page ${i + 1} of ${urls.length}`}
            loading={i < 2 ? 'eager' : 'lazy'} fetchPriority={i === 0 ? 'high' : 'auto'} decoding="async"
            style={{ aspectRatio: ratio || 16 / 9 }}
            className="block h-auto w-full bg-white shadow-sm" />
        ))}
      </div>
    </div>
  );
}

/**
 * The short film that goes with the company profile. The card shows a frame
 * from it with a play button; it plays over the page. The player is only on
 * the page while the sheet is open, so closing it stops the sound, and the
 * film itself is not downloaded until the buyer asks to watch.
 */
function FilmCard({ url, poster, teaser }: { url: string; poster?: string; teaser?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useDialog(open);
  // Someone who has asked their device for less motion gets the still picture.
  const [still] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const preview = useRef<HTMLVideoElement>(null);

  // The moving preview stops while the film itself is playing over it.
  useEffect(() => {
    const v = preview.current;
    if (!v) return;
    if (open) v.pause();
    else v.play().catch(() => {});
  }, [open]);

  return (
    <>
      <Card onClick={() => setOpen(true)}
        picture={teaser && !still
          // a few silent seconds on a loop, so the card moves; muted and inline, so phones allow it
          ? <video ref={preview} src={teaser} poster={poster} autoPlay muted loop playsInline preload="auto"
              tabIndex={-1} aria-hidden="true" className={`${PICTURE} pointer-events-none`} />
          : poster
          ? <img src={poster} alt="" decoding="async" className={PICTURE} />
          // no stored picture: the browser shows a frame from two seconds in, fetching only the start of the file
          : <video src={`${url}#t=2`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden="true" className={`${PICTURE} pointer-events-none`} />}
        badge={<Play className="ml-0.5 h-5 w-5 fill-current sm:h-6 sm:w-6" aria-hidden="true" />}
        title="Watch our film"
        note="A short film from our mill" />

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
            <video src={url} poster={poster} controls autoPlay playsInline preload="metadata"
              className="block aspect-video max-h-[82dvh] w-full bg-black object-contain" />
          </div>
        )}
      </dialog>
    </>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F5F3ED] px-6 text-center">
      <div>{children}</div>
    </div>
  );
}
