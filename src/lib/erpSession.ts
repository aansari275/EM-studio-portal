import type { SupabaseClient } from '@supabase/supabase-js';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { EM_USERS, type StudioUser } from './studioUser';

/**
 * The ERP's sign-in, read from the browser: /studio is on the ERP's own address, so the session she signed in with there is
 * here too, under the ERP client's own name, and the two pages keep it fresh together. Only the ERP build loads this file.
 * The ERP's database decides whether the login may use the studio (studio_may).
 */
const URL_ = import.meta.env.VITE_SUPABASE_URL || 'https://usljdfswxnovlhzmwbvx.supabase.co';
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

export type ErpGate = { ok: true; user: StudioUser } | { ok: false; reason: 'signedOut' | 'closed' | 'error' };
let client: Promise<SupabaseClient> | null = null;
const erp = () => (client ??= import('@supabase/supabase-js').then(({ createClient }) =>
  createClient(URL_, KEY, { auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } })));
let company = '';

/**
 * Her work of before is kept under her Google login of the studio: drafts, the Background Removal set, videos she has seen, the
 * company profile she used last. The same person comes in through the ERP with the same address, so that login's number is used on.
 */
async function sameAsBefore(email: string, erpId: string): Promise<string> {
  const key = `studio.uid.${erpId}`;
  try { const had = localStorage.getItem(key); if (had) return had; } catch { /* looked up again */ }
  for (const c of EM_USERS) {
    try {
      const d = (await getDocs(query(collection(db, c.name), where(c.email, '==', email), limit(1)))).docs[0];
      const uid = d && (c.uid ? String(d.data()[c.uid] || '') : d.id);
      if (uid) { try { localStorage.setItem(key, uid); } catch { /* looked up again next time */ } return uid; }
    } catch { /* the next place */ }
  }
  return erpId;
}

export async function erpGate(): Promise<ErpGate> {
  try {
    const sb = await erp(), { data, error } = await sb.auth.getSession(), s = data.session;
    if (error || !s) return { ok: false, reason: 'signedOut' };
    const a = await sb.rpc('my_access');
    if (a.error) return { ok: false, reason: 'error' };
    company = (a.data as { companies?: { id: string; code: string }[] })?.companies?.find((c) => c.code === 'EMPL')?.id || '';
    const may = company ? await sb.rpc('studio_may', { p_company_id: company }) : null;
    if (may?.error) return { ok: false, reason: 'error' };
    if (may?.data !== true) return { ok: false, reason: 'closed' };
    const email = (s.user.email || '').toLowerCase();
    return { ok: true, user: { uid: await sameAsBefore(email, s.user.id), email, getIdToken: erpToken } };
  } catch {
    return { ok: false, reason: 'error' };
  }
}
/** A session that still runs; the client renews it by itself, `fresh` asks for a new one now. */
async function erpToken(fresh = false): Promise<string> {
  const sb = await erp(), { data } = fresh ? await sb.auth.refreshSession() : await sb.auth.getSession();
  if (!data.session) throw new Error('Sign in again.');
  return data.session.access_token;
}
/** What the studio's functions need to ask the ERP who is calling (netlify/lib/erpUser.mts). */
export const erpHeaders = (): Record<string, string> => ({ apikey: KEY, 'x-erp-company': company });
/** Signed out in the ERP, in this tab or another one. */
export async function onErpSignOut(cb: () => void): Promise<void> {
  (await erp()).auth.onAuthStateChange((e) => { if (e === 'SIGNED_OUT') cb(); });
}
