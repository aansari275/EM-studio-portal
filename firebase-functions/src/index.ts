/**
 * EM Studio's server functions on Firebase (project easternmillscom), moved off Netlify on 20 Dec 2026.
 *
 * The handlers themselves are unchanged: they still live in netlify/functions and take a web Request and
 * return a web Response. This file only adapts them to Cloud Functions (2nd gen) and keeps the same paths
 * through the Hosting rewrites in firebase.json: /api/search, /api/room-setting and /mcp. The library index
 * rebuild keeps its six-hourly timer. The secrets come from Secret Manager, never from a file.
 */
import { onRequest, type Request as FnRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret, defineString } from 'firebase-functions/params';
import type { Response as ExpressResponse } from 'express';

import search from '../../netlify/functions/search.mts';
import roomSetting from '../../netlify/functions/room-setting.mts';
import images from './images.mts';
import showroomPhoto from '../../netlify/functions/showroom-photo.mts';
import mcp from '../../netlify/functions/mcp.mts';
import { buildLibraryIndex } from '../../netlify/lib/libraryIndex.mts';

const GEMINI = defineSecret('STUDIO_GEMINI_API_KEY');
const MCP_TOKEN = defineSecret('STUDIO_MCP_TOKEN');
const WEB_API_KEY = defineString('VITE_FIREBASE_API_KEY', { default: 'AIzaSyBSnzCBh-nhQs2nNuPpV_xpRp29FyUyHuc' });

const RUNTIME_SA = 'em-studio-fn@easternmillscom.iam.gserviceaccount.com';
const common = { region: 'us-central1', serviceAccount: RUNTIME_SA, invoker: 'public' as const };

/** The handlers read process.env, as they did on Netlify. */
function loadEnv(secrets: { gemini?: boolean; mcp?: boolean } = {}) {
  process.env.VITE_FIREBASE_API_KEY = WEB_API_KEY.value();
  if (secrets.gemini) process.env.GEMINI_API_KEY = GEMINI.value();
  if (secrets.mcp) process.env.MCP_TOKEN = MCP_TOKEN.value();
}

/** Express request in, web Request out. Hosting passes the visitor's host in x-forwarded-host. */
function toWebRequest(req: FnRequest): globalThis.Request {
  const host = (req.get('x-forwarded-host') || req.get('host') || 'studio.easternmills.com').split(',')[0].trim();
  const url = `https://${host}${req.originalUrl || req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
  }
  const hasBody = !['GET', 'HEAD'].includes(req.method) && req.rawBody && req.rawBody.length > 0;
  return new Request(url, { method: req.method, headers, body: hasBody ? req.rawBody : undefined });
}

async function sendWebResponse(res: ExpressResponse, r: globalThis.Response) {
  res.status(r.status);
  r.headers.forEach((v, k) => {
    if (k.toLowerCase() === 'content-length' || k.toLowerCase() === 'transfer-encoding') return;
    res.setHeader(k, v);
  });
  res.send(Buffer.from(await r.arrayBuffer()));
}

type Handler = (req: globalThis.Request) => Promise<globalThis.Response> | globalThis.Response;
const wrap = (h: Handler, secrets: { gemini?: boolean; mcp?: boolean } = {}) =>
  async (req: FnRequest, res: ExpressResponse) => {
    loadEnv(secrets);
    try {
      await sendWebResponse(res, await h(toWebRequest(req)));
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'server' });
    }
  };

export const studioSearch = onRequest({ ...common, memory: '512MiB', timeoutSeconds: 60, concurrency: 40 }, wrap(search));

export const studioRoomSetting = onRequest(
  { ...common, memory: '1GiB', timeoutSeconds: 180, secrets: [GEMINI] },
  wrap(roomSetting, { gemini: true }),
);

// small copies of the photos, at the address Netlify had for them (/.netlify/images)
export const studioImages = onRequest({ ...common, memory: '1GiB', cpu: 1, timeoutSeconds: 60, concurrency: 4, maxInstances: 20 }, wrap(images));

// a photo of the showroom list (the ERP and its phone app) into the library; the sign in is the ERP's (netlify/lib/erpUser.mts)
export const studioShowroomPhoto = onRequest({ ...common, memory: '512MiB', timeoutSeconds: 120, concurrency: 8 }, wrap(showroomPhoto));

export const studioMcp = onRequest(
  { ...common, memory: '512MiB', timeoutSeconds: 120, secrets: [MCP_TOKEN] },
  wrap(mcp, { mcp: true }),
);

export const studioLibraryIndex = onSchedule(
  { schedule: '0 */6 * * *', timeZone: 'UTC', region: 'us-central1', serviceAccount: RUNTIME_SA, memory: '1GiB', timeoutSeconds: 540 },
  async () => {
    loadEnv();
    const r = await buildLibraryIndex((m) => console.log(m));
    console.log(JSON.stringify(r));
  },
);
