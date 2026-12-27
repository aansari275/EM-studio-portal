/** A file of public/, wherever the app is served from: the root on the studio's site, /studio inside the ERP. Also read by the server. */
export const asset = (p: string) => `${(import.meta.env?.BASE_URL || '/').replace(/\/$/, '')}${p}`;

/** The studio's own address: buyer links, small photos and the studio's functions stay there. */
export const STUDIO_ORIGIN = 'https://studio.easternmills.com';
