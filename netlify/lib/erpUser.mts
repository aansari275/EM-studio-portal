/**
 * The ERP's sign-in at the studio's own functions (27 Dec 2026: the photo studio is used inside the ERP, erp.easternmills.com).
 *
 * The ERP page or the phone app sends its own session (Authorization: Bearer), the ERP's public browser key (apikey) and the
 * company (x-erp-company). Nothing is decided here: the ERP's database is asked, as that login, whether it may use the photo
 * studio. No key is kept in this repo.
 */
const ERP = () => process.env.ERP_SUPABASE_URL || 'https://usljdfswxnovlhzmwbvx.supabase.co';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);

export class ErpRefusal extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** user: who the session says it is; true only after an rpc went through, because the database checks the session. */
export interface ErpCaller { company: string; user: { uid: string; email: string }; rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> }

/** The caller, when the request carries an ERP session; null when it does not (EM Studio's own Google sign-in). Not checked yet: the first rpc is. */
export function erpCaller(req: Request): ErpCaller | null {
  const company = req.headers.get('x-erp-company') || '', key = req.headers.get('apikey') || '';
  const bearer = req.headers.get('authorization') || '';
  if (!company || !key) return null;
  if (!isUuid(company) || !/^sb_publishable_[\w-]{10,}$/.test(key) || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(bearer)) throw new ErpRefusal(401, 'Sign in again.');
  let said: { sub?: string; email?: string } = {};
  try { said = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString('utf8')); } catch { throw new ErpRefusal(401, 'Sign in again.'); }
  return {
    company,
    user: { uid: String(said.sub || ''), email: String(said.email || '').toLowerCase() },
    async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      const res = await fetch(`${ERP()}/rest/v1/rpc/${fn}`, {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { apikey: key, Authorization: bearer, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_company_id: company, ...args }),
      });
      if (res.ok) return (await res.json()) as T;
      const e = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
      const m = e.message || '', words = m.includes('|') ? m.slice(m.indexOf('|') + 1) : '';
      if (res.status === 401 || /jwt/i.test(m)) throw new ErpRefusal(401, 'Sign in again.');
      if (e.code === '42501') throw new ErpRefusal(403, words || 'Your login does not open the photo studio');
      if (e.code === 'P0002') throw new ErpRefusal(404, words || 'Not found');
      if (words || e.code?.startsWith('22')) throw new ErpRefusal(400, words || 'This could not be saved.');
      throw new Error(`erp ${fn} ${res.status} ${e.code || ''} ${m.slice(0, 160)}`);
    },
  };
}

/** The addresses the ERP's own pages are opened at. The phone app sends no origin. */
const ORIGINS = new Set(['https://erp.easternmills.com', 'https://empl-erp.web.app', 'https://empl-erp.firebaseapp.com']);
export function erpCors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') || '';
  const test = process.env.ERP_TEST_ORIGIN;
  if (!ORIGINS.has(o) && !(test && o === test)) return {};
  return { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-erp-company', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
}
/** A handler that the ERP's pages may call too. */
export const forErp = (h: (req: Request) => Promise<Response> | Response) => async (req: Request): Promise<Response> => {
  const cors = erpCors(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const r = await h(req);
  for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
  return r;
};
