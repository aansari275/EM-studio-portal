/**
 * The studio inside the ERP (27 Dec 2026: Nahid works in erp.easternmills.com, the studio's own site is phased out).
 *
 * One code base, two builds. The site build is as before: Google sign-in, addresses from the root. The ERP build
 * (VITE_IN_ERP=1, STUDIO_BASE=/studio/) is served by the ERP at /studio, uses the ERP's own sign-in, and calls the
 * studio's functions at their full address. Everything between, every page and step, is the same.
 */
import { STUDIO_ORIGIN } from './asset';

export const IN_ERP = import.meta.env.VITE_IN_ERP === '1';

/** Where the studio's functions answer: the same address on the site, the full one from inside the ERP. */
export const API: string = IN_ERP ? (import.meta.env.VITE_STUDIO_API || STUDIO_ORIGIN) : '';

/** The router's root: undefined on the site, /studio inside the ERP. */
export const ROUTER_BASE = (import.meta.env.BASE_URL || '/').replace(/\/$/, '') || undefined;
