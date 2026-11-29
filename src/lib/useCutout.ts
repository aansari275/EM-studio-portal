import { useEffect, useRef, useState } from 'react';
import type { ShowroomProduct } from './firebase';
import { fixStorageUrl, orderedImages } from './img';
import { originalOf } from './photoOriginals';
import { CUT_LABEL, stepJob, type Job } from './jobStatus';
import { keepCutoutPhoto, restoreOriginalPhoto } from './productEdit';

/**
 * Remove background on the photo shown in the Library preview, in place.
 *
 * Run: the stored file (the best copy there is) goes through the same
 * pipeline as Background Removal (`removeBackground`: model, crop re-run,
 * clean up). The cutout is shown on a checkerboard with Keep and Undo;
 * nothing is written until Keep. Keep uploads the PNG through Edit design's
 * upload (3 MB rule) and swaps it into the same position, noting the photo it
 * replaced (`photoOriginals`), so the button then reads Restore original.
 *
 * Closing the dialog while it runs throws the result away (nothing was
 * written). A Keep or Restore already sent finishes on its own: it is one
 * upload and then one document write, so there is no half state to leave.
 */

export type CutoutApi = ReturnType<typeof useCutout>;

/** A stored photo as a File, from the best copy there is. */
async function get(u: string): Promise<File> {
  const res = await fetch(fixStorageUrl(u)).catch(() => { throw new Error('Could not load the photo. Check the connection.'); });
  if (!res.ok) throw new Error(`Could not load the photo (${res.status}).`);
  const blob = await res.blob();
  const name = decodeURIComponent(new URL(u).pathname.split('/').pop() || 'photo').split('/').pop() || 'photo';
  return new File([blob], name, { type: blob.type });
}

type Result = {
  file: File; preview: string; warning: string | null;
  /** The photo it was cut from, for Touch up's Bring back. */
  source: File | null;
  /** It is still a direct cut of `source` (same framing), so Touch up can bring back from it. */
  direct: boolean;
  /** Touch up was applied to it. */
  touched?: boolean;
  /** The photo editor (skew, crop, tone and the rest) changed it. */
  edited?: boolean;
};
/** What the photo editor opens on. `full` only when the photo is a direct cutout of it. */
export type EditJob = {
  url: string; file: File; full?: File; cameraFrame: boolean; hasOriginal: boolean; source: File | null;
  /** The record's main photo, when the photo edited is not it (Colour step: Match to main photo). */
  loadMain?: () => Promise<File>;
};
/** What Touch up opens on: the cutout and the photo it was cut from. */
export type TouchJob = { cut: File; original: File | null; direct: boolean };

export function useCutout(
  product: ShowroomProduct, url: string,
  /** After a Keep or Restore: the saved record and the position of the photo. */
  onSaved: (p: ShowroomProduct, at: number) => void
) {
  const [job, setJob] = useState<Job | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<{ message: string; retry: () => void } | null>(null);
  const [touching, setTouching] = useState<TouchJob | null>(null);
  const [editing, setEditing] = useState<EditJob | null>(null);
  const editGen = useRef(0);
  const gen = useRef(0);
  const mounted = useRef(true);
  const resultRef = useRef<Result | null>(null);
  resultRef.current = result;

  const reset = () => {
    gen.current += 1;
    if (resultRef.current) URL.revokeObjectURL(resultRef.current.preview);
    setJob(null); setResult(null); setError(null); setTouching(null);
  };
  // Another photo or design starts clean; a result for the old one is dropped.
  // Keyed on id and url only, so a slide layout saved meanwhile does not drop it.
  useEffect(reset, [product.id, url]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      gen.current += 1;
      if (resultRef.current) URL.revokeObjectURL(resultRef.current.preview);
    };
  }, []);

  const original = originalOf(product.photoOriginals, url);
  const busy = !!job;

  async function run() {
    if (busy || !url) return;
    reset();
    const mine = gen.current;
    const live = () => mine === gen.current;
    const say = (label: string) => { if (live()) setJob({ label }); };
    const t0 = performance.now();
    try {
      say('Getting the photo');
      const res = await fetch(fixStorageUrl(url)).catch(() => {
        throw new Error('Could not load the photo. Check the connection.');
      });
      if (!res.ok) throw new Error(`Could not load the photo (${res.status}).`);
      const blob = await res.blob();
      const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'photo').split('/').pop() || 'photo.jpg';
      const { normaliseImage } = await import('./imageIntake');
      const file = await normaliseImage(new File([blob], name, { type: blob.type }));
      if (!live()) return;
      const t1 = performance.now();
      say(CUT_LABEL.finding);
      // Loaded only now: the model runtime is large (see bgremove.ts).
      const { removeBackground } = await import('./bgremove');
      const cut = await removeBackground(file, 2000, (st) => say(CUT_LABEL[st]));
      const t2 = performance.now();
      try {
        performance.measure('libcut:fetch', { start: t0, end: t1 });
        performance.measure('libcut:remove', { start: t1, end: t2 });
      } catch { /* older browsers */ }
      if (!live()) return;
      setResult({ file: cut.file, preview: URL.createObjectURL(cut.file), warning: cut.warning, source: file, direct: true });
      setJob(null);
    } catch (e) {
      if (!live()) return;
      setJob(null);
      setError({ message: e instanceof Error ? e.message : 'Could not remove the background.', retry: run });
    }
  }

  function undo() {
    reset();
  }

  async function keep() {
    const r = result;
    if (!r || busy) return;
    setError(null);
    const at = orderedImages(product).indexOf(url);
    const t0 = performance.now();
    setJob({ label: 'Getting ready' });
    try {
      const saved = await keepCutoutPhoto(product, url, r.file, (st) => {
        if (mounted.current) setJob(stepJob(st) || { label: 'Saving to the design' });
      }, () => { if (mounted.current) setJob({ label: 'Saving to the design' }); });
      try { performance.measure('libcut:keep', { start: t0, end: performance.now() }); } catch { /* older browsers */ }
      onSaved(saved, at);
      // The record now shows the kept PNG; the effect on the new url clears the rest.
    } catch (e) {
      if (!mounted.current) return;
      setJob(null);
      setError({ message: e instanceof Error ? e.message : 'Could not save the cutout.', retry: keep });
    }
  }

  async function restore() {
    if (busy || !original) return;
    reset();
    const at = orderedImages(product).indexOf(url);
    setJob({ label: 'Putting the original back' });
    try {
      onSaved(await restoreOriginalPhoto(product, url), at);
    } catch (e) {
      if (!mounted.current) return;
      setJob(null);
      setError({ message: e instanceof Error ? e.message : 'Could not put the original back.', retry: restore });
    }
  }

  /**
   * Touch up: on the cutout just made (its source is in memory), or on a
   * kept cutout, whose original comes from `photoOriginals`. Either way the
   * touched cutout becomes the result on show, and Keep saves it.
   */
  async function touch() {
    if (busy) return;
    if (result) { setTouching({ cut: result.file, original: result.source, direct: result.direct }); return; }
    if (!original || !url) return;
    const mine = gen.current;
    setError(null);
    setJob({ label: 'Getting the photo' });
    try {
      const { normaliseImage } = await import('./imageIntake');
      const [cutFile, origFile] = await Promise.all([get(url), get(original).then(normaliseImage)]);
      if (mine !== gen.current) return;
      setJob(null);
      setTouching({ cut: cutFile, original: origFile, direct: true });
    } catch (e) {
      if (mine !== gen.current) return;
      setJob(null);
      setError({ message: e instanceof Error ? e.message : 'Could not open Touch up.', retry: touch });
    }
  }

  function touchDone(file: File) {
    const t = touching;
    setTouching(null);
    if (!t) return;
    if (resultRef.current) URL.revokeObjectURL(resultRef.current.preview);
    setResult({ file, preview: URL.createObjectURL(file), warning: null, source: t.original, direct: t.direct, touched: true });
  }

  /**
   * The photo editor (touch up, skew, straighten, crop, size, tone) on the
   * photo shown, or on the change on show that is not kept yet. `target` is
   * the photo to edit when it is being switched to at the same moment (a
   * thumbnail's Edit photo). The edited file becomes the change on show, and
   * Keep saves it in place with the photo it replaced on record, so Restore
   * original undoes it.
   */
  /** A loader for the record's main photo (as stored), unless `at` is the main photo. */
  const mainFor = (at: string): (() => Promise<File>) | undefined => {
    const main = orderedImages(product)[0];
    if (!main || main === at) return undefined;
    return async () => {
      const { normaliseImage } = await import('./imageIntake');
      return normaliseImage(await get(main));
    };
  };

  async function edit(target?: string) {
    if (busy) return;
    const r = resultRef.current;
    if (r && !target) {
      setEditing({
        url, file: r.file, full: r.direct && r.source ? r.source : undefined, cameraFrame: r.direct, hasOriginal: !!r.source,
        source: r.source, loadMain: mainFor(url),
      });
      return;
    }
    const at = target || url;
    if (!at) return;
    const mine = ++editGen.current;
    setError(null);
    setJob({ label: 'Getting the photo' });
    try {
      const { normaliseImage } = await import('./imageIntake');
      const file = await normaliseImage(await get(at));
      const origUrl = originalOf(product.photoOriginals, at);
      let full: File | undefined;
      let source: File | null = null;
      if (origUrl) {
        source = await normaliseImage(await get(origUrl)).catch(() => null);
        if (source) {
          const { isDirectCut } = await import('./touchUpGlue');
          if (await isDirectCut(file, source).catch(() => false)) full = source;
        }
      }
      if (mine !== editGen.current || !mounted.current) return;
      setJob(null);
      setEditing({ url: at, file, full, cameraFrame: !origUrl || !!full, hasOriginal: !!source, source, loadMain: mainFor(at) });
    } catch (e) {
      if (mine !== editGen.current || !mounted.current) return;
      setJob(null);
      setError({ message: e instanceof Error ? e.message : 'Could not open the photo.', retry: () => void edit(at) });
    }
  }

  function editDone(file: File, info: { touchOnly: boolean }) {
    const e = editing;
    setEditing(null);
    if (!e || e.url !== url) return;
    if (resultRef.current) URL.revokeObjectURL(resultRef.current.preview);
    setResult({
      file, preview: URL.createObjectURL(file), warning: null, source: e.source,
      direct: info.touchOnly && !!e.full, touched: info.touchOnly, edited: !info.touchOnly,
    });
  }

  return {
    run, undo, keep, restore, busy, job, result, error, original,
    /** The photo shown is a PNG, so a cutout (Touch up only makes sense on one). */
    isPng: /\.png$/i.test(decodeURIComponent(url.split('?')[0] || '')),
    touching, touch, touchDone, closeTouch: () => setTouching(null),
    editing, edit, editDone, closeEdit: () => { editGen.current += 1; setEditing(null); },
  };
}

/** The round buttons on the big photo in the preview (rotate, remove background): 44px targets. */
export const ROUND_BUTTON = 'grid h-11 w-11 place-items-center rounded-full bg-white/95 text-neutral-700 shadow-[0_1px_3px_rgba(0,0,0,0.2)] hover:text-[#2F4C69] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4C69]';
