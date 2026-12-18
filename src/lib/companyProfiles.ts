import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { db, storage } from './firebase';

/**
 * Company profile PDFs that can ride along with a buyer link.
 *
 * Two versions, one per kind of buyer. The studio sees which is which; the
 * buyer only ever sees "Company profile", never the name of the segment.
 * The PDFs are uploaded once on My links and kept in `config/studio_company_profiles`.
 * A link stores its own copy of the file address, so replacing a PDF later
 * changes new links only (same rule as the rugs: a sent link does not move).
 */

export const PROFILE_KINDS = [
  { key: 'high-end', label: 'High end and custom' },
  { key: 'programs', label: 'Programs, design brands and retailers' },
] as const;

export type ProfileKey = (typeof PROFILE_KINDS)[number]['key'];

export interface CompanyProfile {
  key: ProfileKey;
  url: string;
  fileName: string;
  size: number;
  updatedAt?: string;
  /** Small picture of page 1, shown on the buyer page's card. Made at upload. */
  thumbUrl?: string;
  /** Every page as a picture, in order, so the buyer's preview opens at once. Made at upload. */
  pageUrls?: string[];
  /** Width over height of a page, so the preview can hold the space before a picture arrives. */
  pageRatio?: number;
  /** The short film that goes with this profile, if one was uploaded. */
  film?: ProfileFilm;
}

export interface ProfileFilm {
  url: string;
  fileName: string;
  size: number;
  updatedAt?: string;
  /** Small picture of a frame near the start, shown on the buyer page's card. Made at upload. */
  posterUrl?: string;
  /**
   * A few silent seconds of the film, small enough to play on the card itself
   * so the card moves. Not made by the upload: it is cut and stored by hand
   * (see CLAUDE.md), and the card shows the still picture when there is none.
   */
  teaserUrl?: string;
}

/** What a link carries. No label: the buyer must not see the segment. */
export interface CatalogProfile {
  key: ProfileKey;
  url: string;
  /** Address of the film, when the profile had one at the time the link was made. */
  filmUrl?: string;
  /** Small pictures for the two cards on the buyer page, when they were made. */
  thumbUrl?: string;
  filmPosterUrl?: string;
  /** The silent moving preview for the film card, when one was stored. */
  filmTeaserUrl?: string;
  /** The pages as pictures, when they were made. Without them the preview draws the PDF itself. */
  pageUrls?: string[];
  pageRatio?: number;
}

const isHttps = (v: unknown): v is string => typeof v === 'string' && /^https:\/\//.test(v);
/** Page pictures as stored: https addresses only, and never an absurd number of them. */
function readPages(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > 80 || !v.every(isHttps)) return undefined;
  return v as string[];
}
const readRatio = (v: unknown): number | undefined =>
  typeof v === 'number' && v > 0.2 && v < 5 ? v : undefined;

export type CompanyProfiles = Partial<Record<ProfileKey, CompanyProfile>>;

const REF = () => doc(db, 'config', 'studio_company_profiles');
export const PROFILE_MAX_MB = 40;
export const FILM_MAX_MB = 80;
/** The name the buyer's download gets, whichever version it is. */
export const PROFILE_DOWNLOAD_NAME = 'Eastern Mills Company Profile.pdf';

export const profileLabel = (key: string) =>
  PROFILE_KINDS.find((k) => k.key === key)?.label || 'Company profile';

export const isProfileKey = (v: unknown): v is ProfileKey =>
  PROFILE_KINDS.some((k) => k.key === v);

/** Reads a stored link profile, dropping anything malformed. */
export function parseCatalogProfile(v: unknown): CatalogProfile | undefined {
  const p = v as { key?: unknown; url?: unknown; filmUrl?: unknown; thumbUrl?: unknown; filmPosterUrl?: unknown; filmTeaserUrl?: unknown; pageUrls?: unknown; pageRatio?: unknown } | null | undefined;
  if (!p || !isProfileKey(p.key) || typeof p.url !== 'string' || !/^https:\/\//.test(p.url)) return undefined;
  const out: CatalogProfile = { key: p.key, url: p.url };
  if (typeof p.filmUrl === 'string' && /^https:\/\//.test(p.filmUrl)) out.filmUrl = p.filmUrl;
  if (typeof p.thumbUrl === 'string' && /^https:\/\//.test(p.thumbUrl)) out.thumbUrl = p.thumbUrl;
  if (out.filmUrl && typeof p.filmPosterUrl === 'string' && /^https:\/\//.test(p.filmPosterUrl)) out.filmPosterUrl = p.filmPosterUrl;
  if (out.filmUrl && isHttps(p.filmTeaserUrl)) out.filmTeaserUrl = p.filmTeaserUrl;
  const pages = readPages(p.pageUrls);
  if (pages) {
    out.pageUrls = pages;
    const ratio = readRatio(p.pageRatio);
    if (ratio) out.pageRatio = ratio;
  }
  return out;
}

/** Why a chosen file cannot be used, or '' when it can. */
export function profileFileProblem(file: { name: string; type: string; size: number }): string {
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!pdf) return 'The company profile has to be a PDF.';
  if (file.size > PROFILE_MAX_MB * 1024 * 1024) return `That PDF is over ${PROFILE_MAX_MB} MB. Export a smaller one.`;
  if (!file.size) return 'That file is empty.';
  return '';
}

/** Why a chosen film cannot be used, or '' when it can. MP4 only: it plays on every phone and laptop. */
export function filmFileProblem(file: { name: string; type: string; size: number }): string {
  const mp4 = file.type === 'video/mp4' || /\.mp4$/i.test(file.name);
  if (!mp4) return 'The film has to be an MP4.';
  if (file.size > FILM_MAX_MB * 1024 * 1024) return `That film is over ${FILM_MAX_MB} MB. Export a smaller one.`;
  if (!file.size) return 'That file is empty.';
  return '';
}

export async function getCompanyProfiles(): Promise<CompanyProfiles> {
  const snap = await getDoc(REF());
  const raw = (snap.data()?.profiles || {}) as Record<string, Record<string, unknown>>;
  const out: CompanyProfiles = {};
  for (const { key } of PROFILE_KINDS) {
    const p = raw[key];
    if (!p || typeof p.url !== 'string' || !p.url) continue;
    out[key] = {
      key,
      url: p.url,
      fileName: (p.fileName as string) || 'profile.pdf',
      size: typeof p.size === 'number' ? p.size : 0,
      updatedAt: (p.updatedAt as { toDate?: () => Date })?.toDate?.().toISOString(),
    };
    if (typeof p.thumbUrl === 'string' && p.thumbUrl) out[key]!.thumbUrl = p.thumbUrl;
    const pages = readPages(p.pageUrls);
    if (pages) {
      out[key]!.pageUrls = pages;
      const ratio = readRatio(p.pageRatio);
      if (ratio) out[key]!.pageRatio = ratio;
    }
    const f = p.film as Record<string, unknown> | undefined;
    if (f && typeof f.url === 'string' && f.url) {
      out[key]!.film = {
        url: f.url,
        fileName: (f.fileName as string) || 'film.mp4',
        size: typeof f.size === 'number' ? f.size : 0,
        updatedAt: (f.updatedAt as { toDate?: () => Date })?.toDate?.().toISOString(),
      };
      if (typeof f.posterUrl === 'string' && f.posterUrl) out[key]!.film!.posterUrl = f.posterUrl;
      if (typeof f.teaserUrl === 'string' && f.teaserUrl) out[key]!.film!.teaserUrl = f.teaserUrl;
    }
  }
  return out;
}

/**
 * Makes the card picture for a file just uploaded and stores it beside it.
 * A picture is a nicety: if it cannot be made, the upload still stands and the
 * buyer page shows a plain card. Returns null then, which also clears the
 * picture of the file being replaced.
 */
async function cardPicture(kind: 'cover' | 'poster', file: File, path: string): Promise<string | null> {
  try {
    const t = await import('./profileThumbs');
    const blob = kind === 'cover' ? await t.pdfCoverBlob(file) : await t.filmPosterBlob(file);
    if (!blob) return null;
    const r = ref(storage, path.replace(/\.(pdf|mp4)$/, `-${kind}.jpg`));
    await uploadBytes(r, blob, { contentType: 'image/jpeg' });
    return await getDownloadURL(r);
  } catch {
    return null;
  }
}

/**
 * Every page of the PDF as a picture, stored beside it. The buyer's preview
 * shows these straight away, so nothing has to be downloaded and drawn first.
 * All or nothing: a preview with pages missing would be worse than the slower
 * one, so any failure returns null and the preview draws the PDF itself.
 */
async function pagePictures(file: File, path: string): Promise<{ urls: string[]; ratio: number } | null> {
  try {
    const t = await import('./profileThumbs');
    const { blobs, ratio } = await t.pdfPageBlobs(file);
    if (!blobs.length) return null;
    const base = path.replace(/\.pdf$/, '');
    const urls: string[] = [];
    for (let i = 0; i < blobs.length; i++) {
      const r = ref(storage, `${base}-p${String(i + 1).padStart(2, '0')}.jpg`);
      await uploadBytes(r, blobs[i], { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' });
      urls.push(await getDownloadURL(r));
    }
    return { urls, ratio };
  } catch {
    return null;
  }
}

/** Upload (or replace) one version. The old file stays in Storage for links already sent. */
export async function uploadCompanyProfile(key: ProfileKey, file: File, by?: string): Promise<void> {
  const problem = profileFileProblem(file);
  if (problem) throw new Error(problem);
  const path = `company-profiles/${key}-${Date.now()}.pdf`;
  const r = ref(storage, path);
  await uploadBytes(r, file, { contentType: 'application/pdf' });
  const url = await getDownloadURL(r);
  const thumbUrl = await cardPicture('cover', file, path);
  const pages = await pagePictures(file, path);
  await setDoc(REF(), {
    profiles: {
      [key]: {
        url, path, thumbUrl, pageUrls: pages?.urls ?? null, pageRatio: pages?.ratio ?? null,
        fileName: file.name, size: file.size, updatedAt: serverTimestamp(), updatedBy: by || null,
      },
    },
  }, { merge: true });
}

/**
 * Upload (or replace) the film for one version. It sits beside the PDF in the
 * same config entry, so the merge leaves the PDF as it is. Like the PDF, the
 * old file stays in Storage for links already sent.
 */
export async function uploadCompanyFilm(key: ProfileKey, file: File, by?: string): Promise<void> {
  const problem = filmFileProblem(file);
  if (problem) throw new Error(problem);
  const path = `company-profiles/${key}-film-${Date.now()}.mp4`;
  const r = ref(storage, path);
  await uploadBytes(r, file, { contentType: 'video/mp4' });
  const url = await getDownloadURL(r);
  const posterUrl = await cardPicture('poster', file, path);
  await setDoc(REF(), {
    profiles: {
      // teaserUrl: null, because a teaser cut from the film being replaced would show the wrong film
      [key]: { film: { url, path, posterUrl, teaserUrl: null, fileName: file.name, size: file.size, updatedAt: serverTimestamp(), updatedBy: by || null } },
    },
  }, { merge: true });
}

/** The copy a link keeps. Firestore rejects undefined, so the film is only set when there is one. */
export function forLink(p: CompanyProfile | undefined): CatalogProfile | null {
  if (!p) return null;
  const out: CatalogProfile = { key: p.key, url: p.url };
  if (p.thumbUrl) out.thumbUrl = p.thumbUrl;
  if (p.pageUrls?.length) {
    out.pageUrls = p.pageUrls;
    if (p.pageRatio) out.pageRatio = p.pageRatio;
  }
  if (p.film?.url) {
    out.filmUrl = p.film.url;
    if (p.film.posterUrl) out.filmPosterUrl = p.film.posterUrl;
    if (p.film.teaserUrl) out.filmTeaserUrl = p.film.teaserUrl;
  }
  return out;
}
