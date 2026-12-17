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
}

/** What a link carries. No label: the buyer must not see the segment. */
export interface CatalogProfile {
  key: ProfileKey;
  url: string;
}

export type CompanyProfiles = Partial<Record<ProfileKey, CompanyProfile>>;

const REF = () => doc(db, 'config', 'studio_company_profiles');
export const PROFILE_MAX_MB = 40;
/** The name the buyer's download gets, whichever version it is. */
export const PROFILE_DOWNLOAD_NAME = 'Eastern Mills Company Profile.pdf';

export const profileLabel = (key: string) =>
  PROFILE_KINDS.find((k) => k.key === key)?.label || 'Company profile';

export const isProfileKey = (v: unknown): v is ProfileKey =>
  PROFILE_KINDS.some((k) => k.key === v);

/** Reads a stored link profile, dropping anything malformed. */
export function parseCatalogProfile(v: unknown): CatalogProfile | undefined {
  const p = v as { key?: unknown; url?: unknown } | null | undefined;
  if (!p || !isProfileKey(p.key) || typeof p.url !== 'string' || !/^https:\/\//.test(p.url)) return undefined;
  return { key: p.key, url: p.url };
}

/** Why a chosen file cannot be used, or '' when it can. */
export function profileFileProblem(file: { name: string; type: string; size: number }): string {
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!pdf) return 'The company profile has to be a PDF.';
  if (file.size > PROFILE_MAX_MB * 1024 * 1024) return `That PDF is over ${PROFILE_MAX_MB} MB. Export a smaller one.`;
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
  }
  return out;
}

/** Upload (or replace) one version. The old file stays in Storage for links already sent. */
export async function uploadCompanyProfile(key: ProfileKey, file: File, by?: string): Promise<void> {
  const problem = profileFileProblem(file);
  if (problem) throw new Error(problem);
  const path = `company-profiles/${key}-${Date.now()}.pdf`;
  const r = ref(storage, path);
  await uploadBytes(r, file, { contentType: 'application/pdf' });
  const url = await getDownloadURL(r);
  await setDoc(REF(), {
    profiles: {
      [key]: { url, path, fileName: file.name, size: file.size, updatedAt: serverTimestamp(), updatedBy: by || null },
    },
  }, { merge: true });
}

export const forLink = (p: CompanyProfile | undefined): CatalogProfile | null =>
  p ? { key: p.key, url: p.url } : null;
