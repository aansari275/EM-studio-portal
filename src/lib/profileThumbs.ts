import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * The small pictures the buyer page shows on the company profile and film
 * cards: the first page of the PDF, and a frame from the start of the film.
 *
 * Made in the studio's browser at upload time, from the file she just chose,
 * so the buyer page only ever loads a small JPEG and never the PDF library.
 * This file is loaded only when a profile or film is uploaded.
 */

const WIDTH = 960;
const WAIT_MS = 20000;

const toJpeg = (c: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/jpeg', 0.82));

function within<T>(p: Promise<T>, ms = WAIT_MS): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timed out')), ms)),
  ]);
}

/** Page 1 of the PDF as a JPEG, at its own proportions. */
export async function pdfCoverBlob(file: File): Promise<Blob | null> {
  const doc = await within(getDocument({ data: await file.arrayBuffer() }).promise);
  try {
    const page = await doc.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: WIDTH / natural.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await within(page.render({ canvas, viewport }).promise);
    return await toJpeg(canvas);
  } finally {
    doc.destroy().catch(() => {});
  }
}

const PAGE_WIDTH = 1600;
const MAX_PAGES = 80;

/**
 * Every page as a JPEG, wide enough to stay sharp on a laptop, plus the shape
 * of a page (width over height). Throws if any page cannot be drawn, because a
 * preview with holes in it is worse than none.
 */
export async function pdfPageBlobs(file: File): Promise<{ blobs: Blob[]; ratio: number }> {
  const doc = await within(getDocument({ data: await file.arrayBuffer() }).promise);
  try {
    if (doc.numPages > MAX_PAGES) throw new Error('too many pages');
    const blobs: Blob[] = [];
    let ratio = 16 / 9;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const natural = page.getViewport({ scale: 1 });
      if (n === 1) ratio = natural.width / natural.height;
      const viewport = page.getViewport({ scale: PAGE_WIDTH / natural.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await within(page.render({ canvas, viewport }).promise);
      const blob = await toJpeg(canvas);
      if (!blob) throw new Error(`page ${n} could not be saved`);
      blobs.push(blob);
      canvas.width = 0; // let the browser free the pixels before the next page
    }
    return { blobs, ratio };
  } finally {
    doc.destroy().catch(() => {});
  }
}

/** A frame from near the start of the film as a JPEG, at the film's own proportions. */
export async function filmPosterBlob(file: File, atSeconds = 2): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const once = (name: string) =>
      new Promise<void>((resolve, reject) => {
        v.addEventListener(name, () => resolve(), { once: true });
        v.addEventListener('error', () => reject(new Error('could not read the film')), { once: true });
      });
    const ready = once('loadeddata');
    v.src = url;
    await within(ready);
    const seeked = once('seeked');
    v.currentTime = Math.min(atSeconds, (v.duration || atSeconds * 2) / 2);
    await within(seeked);
    if (!v.videoWidth || !v.videoHeight) return null;
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = Math.round((WIDTH * v.videoHeight) / v.videoWidth);
    canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
    return await toJpeg(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}
