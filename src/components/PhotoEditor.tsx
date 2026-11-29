import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  DEFAULT_SETTINGS, MAX_ANGLE, NEUTRAL_TONE, applyTone, autoTone, hasAlpha, paperReference, isDefaultSettings, plan,
  rescalePlan, sampleSteps, startQuad, warp,
  type EditSettings, type Frame, type Pt, type Px, type Quad, type Rect, type Tone,
} from '../lib/photoEdit';
import { decode, encode, headOf, paint, pixelsAt, pixelsOf, takeAlpha } from '../lib/canvasImage';
import { jpegFocal35 } from '../lib/imageFormat';
import { decontaminate } from '../lib/maskRefine';
import { useTabActive } from '../lib/tabContext';
import { SizePanel } from './PhotoEditorSize';
import { Spinner } from './Working';
import { useSlow } from '../lib/useSlow';
import { EMPTY_SIZE, ratioText, estimateNote, type SizeFields } from '../lib/rugSize';
import { renderStrokes, touchSource, EMPTY_HISTORY, NOT_DIRECT, type Stroke } from '../lib/touchUp';
import { bitmapOf, prepareTouch, renderTouchFull, useTouchState } from '../lib/touchUpGlue';
import { TouchCanvas, TouchPanel } from './TouchUp';
import { applyColour } from '../lib/colourFix';
import { ColourPanel } from './PhotoEditorColour';
import { colourActive, colourMarks, isPicking, pickAt, useColour } from '../lib/useColour';

/**
 * The photo editor: touch up (cutouts only), fix skew, straighten, crop, size
 * and tone, in a modal.
 *
 * UI only. Every pixel operation is in lib/photoEdit.ts, and the preview
 * (about 1000px) runs the same code as the final render, so what she sees is
 * what gets saved. Apply hands back a new File; the caller keeps the original
 * so the tile's undo can restore it.
 */

type Tool = 'touch' | 'skew' | 'straighten' | 'crop' | 'size' | 'colour' | 'tone';
/** First for a cutout, so skew, crop and the rest apply on top of the touched up cutout. */
const TOUCH_TOOL: { id: Tool; label: string } = { id: 'touch', label: 'Touch up' };
const TOOLS: { id: Tool; label: string }[] = [
  { id: 'skew', label: 'Fix skew' },
  { id: 'straighten', label: 'Straighten' },
  { id: 'crop', label: 'Crop' },
  { id: 'size', label: 'Size' },
  { id: 'colour', label: 'Colour' },
  { id: 'tone', label: 'Tone' },
];
const CORNER_NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const PREVIEW_SIDE = 1000;
const MIN_CROP = 0.05;
/** The result's long side. */
const OUT_SIDE = 2000;
/**
 * The largest working copy Apply samples from, long side. A 42 MP original is
 * ~170 MB of pixels; 6000px is ~95 MB and still gives the far end of a rug
 * shot end-on enough detail for a 2000px result.
 */
const WORK_MAX = 6000;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export default function PhotoEditor({
  file, full, cameraFrame = true, hasOriginal = false, initialTool, loadMain, onApply, onClose,
}: {
  file: File;
  /**
   * The full-resolution photo `file` was cut out of, same framing. Apply then
   * samples this (with `file`'s transparency) rather than the smaller cutout.
   */
  full?: File;
  /** The photo is still the camera's own frame (not cropped or warped before). */
  cameraFrame?: boolean;
  /** The tile keeps an original, even if `full` is not given (edited after the cut): says why Bring back is off. */
  hasOriginal?: boolean;
  /** Open on this step (Check this opens on Touch up). */
  initialTool?: 'touch';
  /**
   * The main photo of this rug, when the photo being edited is not it: offers
   * Match to main photo in the Colour step.
   */
  loadMain?: () => Promise<File>;
  /** `touchOnly`: only Touch up changed it, so it is still a direct cut of the original. */
  onApply: (edited: File, info: { touchOnly: boolean }) => void;
  onClose: () => void;
}) {
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [fullBmp, setFullBmp] = useState<ImageBitmap | null>(null);
  /** The original finished decoding (or failed), so Touch up can start. */
  const [fullDone, setFullDone] = useState(false);
  const [frame, setFrame] = useState<Frame>({});
  const [preview, setPreview] = useState<Px | null>(null);
  const [error, setError] = useState('');
  const [picked, setTool] = useState<Tool | null>(initialTool ?? null);
  const [settings, setSettings] = useState<EditSettings>(DEFAULT_SETTINGS);
  const [comparing, setComparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const slow = useSlow(busy);
  /** What Auto last used, shown under Levels. */
  const [autoNote, setAutoNote] = useState('');
  const [autoBusy, setAutoBusy] = useState(false);
  const [sizeFields, setSizeFields] = useState<SizeFields>(EMPTY_SIZE);
  const dialog = useRef<HTMLDivElement>(null);

  // Decode once. The bitmap is kept for the full size render on Apply.
  useEffect(() => {
    let live = true;
    let made: ImageBitmap | null = null;
    decode(file)
      .then((b) => {
        made = b;
        if (!live) return b.close();
        setBmp(b);
        setPreview(pixelsOf(b, PREVIEW_SIDE));
      })
      .catch(() => live && setError('This photo could not be opened for editing.'));
    return () => { live = false; made?.close(); };
  }, [file]);

  // The full-resolution original, when the photo is a cutout of it. Opening
  // the editor never waits for it; Apply does.
  useEffect(() => {
    if (!full) return;
    let live = true;
    let made: ImageBitmap | null = null;
    decode(full)
      .then((b) => { made = b; if (live) { setFullBmp(b); setFullDone(true); } else b.close(); })
      .catch(() => { if (live) setFullDone(true); });
    return () => { live = false; made?.close(); };
  }, [full]);

  // The lens, from EXIF, for working out a rug's true proportions. Only
  // meaningful while the photo is the camera's own frame.
  useEffect(() => {
    if (!cameraFrame) return;
    let live = true;
    headOf(full || file).then((b) => {
      const f35 = jpegFocal35(b);
      if (live && f35) setFrame({ focal: f35 / 43.27 });
    }).catch(() => {});
    return () => { live = false; };
  }, [file, full, cameraFrame]);

  useEffect(() => { dialog.current?.focus(); }, []);

  // Touch up, for a cutout. `base` is the cutout as it came; `preview` below
  // is it with the touch up strokes, which the other steps work on.
  const base = preview;
  const isCut = useMemo(() => !!base && hasAlpha(base), [base]);
  const tool: Tool = picked ?? (isCut ? 'touch' : 'skew');
  const tools = isCut ? [TOUCH_TOOL, ...TOOLS] : TOOLS;
  const prepared = useMemo(() => {
    if (!bmp || !isCut || (full && !fullDone)) return null;
    const p = prepareTouch(bmp, fullBmp, !!full);
    return !full && hasOriginal ? { ...p, reason: NOT_DIRECT } : p;
  }, [bmp, isCut, full, fullDone, fullBmp, hasOriginal]);
  const tabActive = useTabActive();
  const touch = useTouchState(tabActive && tool === 'touch' && !busy, prepared);
  const done = touch.state.history.done;
  // The other steps see the strokes once she leaves Touch up (replaying on
  // every stroke while painting would make the brush stutter).
  const [seenDone, setSeenDone] = useState<Stroke[]>(done);
  if (tool !== 'touch' && seenDone !== done) setSeenDone(done);
  const wantOrig = seenDone.length > 0;
  const origSmall = useMemo(
    () => (base && fullBmp && prepared && !prepared.reason && wantOrig ? pixelsAt(fullBmp, base.width, base.height) : null),
    [base, fullBmp, prepared, wantOrig]
  );
  const touched = useMemo(
    () => (base && seenDone.length ? renderStrokes(base, touchSource(base, origSmall), seenDone) : base),
    [base, origSmall, seenDone]
  );

  const start = useMemo(() => (touched ? startQuad(touched) : null), [touched]);
  const set = (patch: Partial<EditSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const setTone = (patch: Partial<Tone>) => setSettings((s) => ({ ...s, tone: { ...s.tone, ...patch } }));

  // The view lags the sliders by a frame rather than making them stutter.
  const view = useDeferredValue(settings);
  const geometry = useMemo(() => {
    if (!touched) return null;
    if (tool === 'skew' || tool === 'touch') return touched;
    try {
      const upTo = tool === 'tone' || tool === 'size' || tool === 'colour' ? 'all' : 'straighten';
      return warp(touched, plan(touched.width, touched.height, view, PREVIEW_SIDE, upTo, frame));
    } catch {
      return touched; // corners in a line: show the photo until they are moved apart
    }
  }, [touched, tool, view, frame]);

  // The photo framed as the result will be (skew, straighten, size, crop), for
  // the Colour step: the grey card is sampled on it and the match measures it.
  // Only worked out while it is needed (in the Colour step, or once a match is
  // set): on the other steps it would be a second warp on every drag.
  const [hasMatch, setHasMatch] = useState(false);
  const framed = useMemo(() => {
    if (!touched) return null;
    if (tool === 'tone' || tool === 'size' || tool === 'colour') return geometry;
    if (!hasMatch) return null;
    try { return warp(touched, plan(touched.width, touched.height, view, PREVIEW_SIDE, 'all', frame)); }
    catch { return touched; }
    // only geometry matters here, not tone
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [touched, tool, geometry, hasMatch, view.quad, view.angle, view.crop, view.stretch, view.shape, frame]);
  const colour = useColour(framed);
  if (hasMatch !== !!colour.state.match) setHasMatch(!!colour.state.match);
  const colourOps = useDeferredValue(colour.ops);
  const colourOn = colourActive(colour.state);

  // How the shape is being decided (the estimate, the stretch in use), for
  // the Fix skew and Size panels. Cheap: no pixels involved.
  const info = useMemo(() => {
    if (!touched) return null;
    try { return plan(touched.width, touched.height, { ...settings, crop: null }, PREVIEW_SIDE, 'all', frame).info; }
    catch { return null; }
  }, [touched, settings, frame]);

  // The result's size in pixels, from the photo Apply will actually sample.
  const source = fullBmp || bmp;
  const outSize = useMemo(() => {
    if (!source) return null;
    try {
      const p = plan(source.width, source.height, settings, OUT_SIDE, 'all', frame);
      return { w: p.outW, h: p.outH };
    } catch { return null; }
  }, [source, settings, frame]);
  // Auto corrects the photo, not the rug's own range. On a cutout of a photo
  // shot on the white paper floor, the floor the cutout removed is the
  // reference: it is made neutral and near white, and the rug gets the same
  // correction. Otherwise only a small, hue-free correction.
  const runAuto = useCallback(async () => {
    if (!touched || autoBusy) return;
    setAutoBusy(true);
    try {
      let result = null as ReturnType<typeof autoTone> | null;
      if (full && hasAlpha(touched)) {
        try {
          const orig = fullBmp || await decode(full);
          const ref = paperReference(pixelsAt(orig, touched.width, touched.height), touched);
          if (orig !== fullBmp) orig.close();
          result = 'ref' in ref ? autoTone(touched, ref.ref) : autoTone(touched, null, ref.miss);
        } catch { /* fall back below */ }
      }
      if (!result) result = autoTone(geometry || touched, null);
      const r = result;
      setSettings((s) => ({ ...s, tone: { ...s.tone, ...r.patch } }));
      setAutoNote(r.note);
    } finally {
      setAutoBusy(false);
    }
  }, [touched, geometry, full, fullBmp, autoBusy]);

  const shown = useMemo(
    () => (comparing ? preview : geometry && applyTone(applyColour(geometry, colourOps), view.tone)),
    [comparing, preview, geometry, view.tone, colourOps]
  );

  const apply = useCallback(async () => {
    if (!bmp || busy) return;
    const plain = isDefaultSettings(settings) && !colourOn;
    if (plain && !done.length) { onClose(); return; }
    setBusy(true);
    setError('');
    // let the busy state paint before the main thread is taken for a second or two
    await new Promise((r) => setTimeout(r, 30));
    let touchedBmp: ImageBitmap | null = null;
    try {
      // Touch up first, at the cutout's own size, so nothing loses resolution;
      // the other steps then work on the touched cutout.
      let cut = bmp;
      if (done.length) {
        const t = renderTouchFull(bmp, fullBmp, !!prepared && !prepared.reason, done);
        if (plain) {
          const { blob } = await encode(t);
          const base = file.name.replace(/\.[^.]+$/, '').replace(/-edit$/, '');
          onApply(new File([blob], `${base}-edit.png`, { type: 'image/png' }), { touchOnly: true });
          return;
        }
        cut = touchedBmp = await bitmapOf(t);
      }
      // Sample the best photo there is: the full-resolution original when
      // this is a cutout of it (its mask goes on top), else the photo itself.
      let src = cut;
      if (full) src = fullBmp || await decode(full);
      const natW = src.width, natH = src.height;
      // The result is sized from the full-resolution frame, long side up to 2000.
      const p = plan(natW, natH, settings, OUT_SIDE, 'all', frame);
      // Work from a copy just big enough that the most stretched part (the far
      // end of a rug under perspective) is sampled about 1:1, and no bigger
      // than WORK_MAX; the squeezed parts are supersampled instead.
      const steps = sampleSteps(p);
      const k = Math.min(1, WORK_MAX / Math.max(natW, natH), 1 / Math.max(steps.min, 1e-6));
      const work = pixelsOf(src, Math.max(natW, natH) * k);
      if (full && preview && hasAlpha(preview)) {
        // The cutout's refined mask (made at its own size, up to 2000px) goes
        // onto the full-resolution photo, smoothly scaled; then the edge
        // pixels take the rug's colour again, as they do in the cutout.
        takeAlpha(work, cut);
        decontaminate(work.data, work.width, work.height, Math.max(4, Math.round((4 * work.width) / cut.width)));
      }
      const pw = rescalePlan(p, natW, natH, work.width, work.height);
      const ss = Math.max(1, Math.min(3, Math.ceil(steps.max * (work.width / natW) - 0.25)));
      // Colour first (gains in linear light, then the match), then Tone: the
      // same order as the preview.
      const out = applyTone(applyColour(warp(work, pw, ss), colour.ops), settings.tone);
      if (src !== cut && src !== fullBmp) src.close();
      const { blob, type, ext } = await encode(out);
      const base = file.name.replace(/\.[^.]+$/, '').replace(/-edit$/, '');
      onApply(new File([blob], `${base}-edit.${ext}`, { type }), { touchOnly: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply the changes.');
      setBusy(false);
    } finally {
      touchedBmp?.close();
    }
  }, [bmp, fullBmp, full, preview, busy, settings, frame, file.name, onApply, onClose, done, prepared, colour.ops, colourOn]);

  // Escape and Enter belong to the editor while it is open, not to the form
  // under it, and only while its tab is the visible one.
  useEffect(() => {
    if (!tabActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        if (!busy) onClose();
      } else if (e.key === 'Enter') {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'BUTTON' || t.tagName === 'A' || t.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        apply();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [apply, busy, onClose, tabActive]);

  const changed = !isDefaultSettings(settings) || done.length > 0 || colourOn;
  const marks = tool === 'colour' && !comparing ? colourMarks(colour) : null;
  const onPick = tool === 'colour' && isPicking(colour) && !busy && framed
    ? (at: Pt) => pickAt(colour, framed, at) : undefined;

  return (
    <div className="fixed inset-0 z-[60] flex items-stretch justify-center bg-black/60 sm:items-center sm:p-6"
      role="dialog" aria-modal="true" aria-label="Edit photo" onClick={() => !busy && onClose()}>
      <div ref={dialog} tabIndex={-1} onClick={(e) => e.stopPropagation()}
        className={'flex max-h-full w-full max-w-[1100px] flex-col overflow-hidden bg-white outline-none sm:rounded-md sm:shadow-xl ' +
          // painting wants all the room there is
          (tool === 'touch' ? 'h-full sm:h-[92vh]' : '')}>
        <div className="flex items-center gap-4 border-b border-neutral-100 px-5 py-4">
          <h2 className="font-serif text-[21px]">Edit photo</h2>
          <span className="hidden truncate text-[12px] text-neutral-400 sm:block">{file.name}</span>
          <div className="flex-1" />
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
            className="rounded p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {tool === 'touch' ? (
            prepared ? (
              <TouchCanvas prepared={prepared} strokes={done} mode={touch.mode} smart={touch.state.smart}
                size={touch.state.size} comparing={comparing} disabled={busy} onStroke={touch.onStroke} />
            ) : (
              <div className="grid min-h-[280px] flex-1 place-items-center bg-neutral-100 text-[13px] text-neutral-500 sm:min-h-[420px]">
                <span className="flex items-center gap-2"><Spinner /> Opening the original photo</span>
              </div>
            )
          ) : (
            <Stage px={shown} tool={comparing ? null : tool} settings={settings} start={start}
              onQuad={(quad) => set({ quad })} onCrop={(crop) => set({ crop })} marks={marks} onPick={onPick} />
          )}

          <div className="flex shrink-0 flex-col border-t border-neutral-100 md:w-[344px] md:border-l md:border-t-0">
            <div role="tablist" aria-label="Tools" className="flex overflow-x-auto border-b border-neutral-100">
              {tools.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tool === t.id}
                  onClick={() => setTool(t.id)}
                  className={
                    'min-h-[44px] flex-1 whitespace-nowrap border-b-[1.5px] px-[3px] py-3 text-[12px] transition-colors ' +
                    (tool === t.id
                      ? 'border-[#2F4C69] font-semibold text-neutral-900'
                      : 'border-transparent text-neutral-400 hover:text-neutral-700')
                  }>
                  {t.label}
                </button>
              ))}
            </div>

            <div className="max-h-[38vh] overflow-y-auto px-5 py-4 md:max-h-none md:flex-1">
              {tool === 'touch' && prepared && (
                <TouchPanel state={{ ...touch.state, mode: touch.mode }} onChange={touch.setState} reason={touch.reason}
                  fullLong={prepared.fullLong} disabled={busy} />
              )}

              {tool === 'skew' && (
                <div className="space-y-3 text-[12.5px] text-neutral-500">
                  <p>Drag the four corners onto the corners of the rug. Apply squares it up.</p>
                  {settings.quad && info?.estimate && (
                    <p className="rounded-sm bg-neutral-50 px-3 py-2 text-neutral-600" aria-live="polite">
                      Proportions from the corners: <b className="font-semibold tabular-nums">{ratioText(info.estimate.ratio)}</b>{' '}
                      (width : length). {estimateNote(info.estimate, cameraFrame)}
                      {' '}Change them in Size.
                    </p>
                  )}
                  {start && !settings.quad && (
                    <button type="button" onClick={() => set({ quad: start })}
                      className="font-semibold text-[#2F4C69] hover:underline">
                      Use these corners
                    </button>
                  )}
                  {settings.quad && (
                    <button type="button" onClick={() => set({ quad: null })}
                      className="font-semibold text-[#2F4C69] hover:underline">
                      Clear skew fix
                    </button>
                  )}
                </div>
              )}

              {tool === 'straighten' && (
                <Slider label="Angle" min={-MAX_ANGLE} max={MAX_ANGLE} step={0.1} value={settings.angle}
                  format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`} onChange={(angle) => set({ angle })} />
              )}

              {tool === 'crop' && (
                <div className="space-y-3 text-[12.5px] text-neutral-500">
                  <p>Drag the corners, or drag inside the box to move it.</p>
                  {settings.crop && (
                    <button type="button" onClick={() => set({ crop: null })}
                      className="font-semibold text-[#2F4C69] hover:underline">
                      Clear crop
                    </button>
                  )}
                </div>
              )}

              {tool === 'size' && info && (
                <SizePanel settings={settings} info={info} hasSkew={!!settings.quad} cameraFrame={cameraFrame}
                  outSize={outSize} fields={sizeFields} onFields={setSizeFields} onChange={(patch) => set(patch)} />
              )}

              {tool === 'colour' && (
                <ColourPanel c={colour} px={framed} loadMain={loadMain} disabled={busy} />
              )}

              {tool === 'tone' && (
                <div className="space-y-4">
                  <div className="flex items-center">
                    <span className="flex-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400">Levels</span>
                    <button type="button" disabled={!geometry || autoBusy}
                      onClick={runAuto}
                      title="Older auto: levels and colour cast from the white floor. For a gentler fix use the Colour step."
                      className="rounded-sm px-1.5 py-1 text-[12px] text-neutral-500 underline underline-offset-2 hover:text-neutral-900">
                      {autoBusy ? 'Auto levels…' : 'Auto levels'}
                    </button>
                  </div>
                  {autoNote && (
                    <p className="-mt-2 text-[12px] text-neutral-500" aria-live="polite">{autoNote}</p>
                  )}
                  <Slider label="Black point" min={0} max={254} value={settings.tone.black}
                    onChange={(black) => setTone({ black: Math.min(black, settings.tone.white - 1) })} />
                  <Slider label="Midtones" min={-100} max={100} value={Math.round(Math.log2(settings.tone.gamma) * 50)}
                    onChange={(v) => setTone({ gamma: Math.pow(2, v / 50) })} />
                  <Slider label="White point" min={1} max={255} value={settings.tone.white}
                    onChange={(white) => setTone({ white: Math.max(white, settings.tone.black + 1) })} />
                  <div className="border-t border-neutral-100" />
                  <Slider label="Brightness" min={-100} max={100} value={settings.tone.brightness} onChange={(brightness) => setTone({ brightness })} />
                  <Slider label="Contrast" min={-100} max={100} value={settings.tone.contrast} onChange={(contrast) => setTone({ contrast })} />
                  <Slider label="Saturation" min={-100} max={100} value={settings.tone.saturation} onChange={(saturation) => setTone({ saturation })} />
                  <Slider label="Warmth" min={-100} max={100} value={settings.tone.warmth} onChange={(warmth) => setTone({ warmth })} />
                  <Slider label="Tint" min={-100} max={100} value={settings.tone.tint}
                    format={(v) => (v > 0 ? `+${v} magenta` : v < 0 ? `${v} green` : '0')} onChange={(tint) => setTone({ tint })} />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-neutral-100 px-5 py-3.5">
          <button type="button" onClick={() => {
            setSettings({ ...DEFAULT_SETTINGS, tone: NEUTRAL_TONE }); setAutoNote(''); colour.reset();
            touch.setState((s) => ({ ...s, history: EMPTY_HISTORY }));
          }}
            disabled={!changed || busy} className="text-[13px] text-neutral-500 hover:text-neutral-900 disabled:opacity-40">
            Reset
          </button>
          <button type="button" disabled={!changed || busy}
            onPointerDown={() => setComparing(true)}
            onPointerUp={() => setComparing(false)}
            onPointerLeave={() => setComparing(false)}
            onKeyDown={(e) => { if (e.key === ' ') { e.preventDefault(); setComparing(true); } }}
            onKeyUp={(e) => { if (e.key === ' ') setComparing(false); }}
            onContextMenu={(e) => e.preventDefault()}
            aria-pressed={comparing}
            className="select-none rounded-sm border border-neutral-200 px-3 py-1.5 text-[12.5px] font-semibold hover:border-neutral-400 disabled:opacity-40">
            Hold to compare
          </button>
          {error && <span role="alert" className="text-[12.5px] text-red-600">{error}</span>}
          <div className="flex-1" />
          <button type="button" onClick={onClose} disabled={busy} className="text-[13px] text-neutral-500 hover:text-neutral-900">
            Cancel
          </button>
          {busy && (
            <span role="status" className="text-[12px] text-neutral-500">
              {slow ? 'Still working, large photo' : done.length && isDefaultSettings(settings) && !colourOn ? 'Applying touch up' : 'Applying at full size'}
            </span>
          )}
          <button type="button" onClick={apply} disabled={!bmp || busy}
            className="flex items-center gap-1.5 rounded-sm bg-[#2F4C69] px-[18px] py-2.5 text-[13px] font-semibold text-white disabled:opacity-60">
            {busy && <Spinner />}
            {busy ? 'Applying…' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Slider({
  label, min, max, step = 1, value, onChange, format,
}: {
  label: string; min: number; max: number; step?: number; value: number;
  onChange: (v: number) => void; format?: (v: number) => string;
}) {
  return (
    <label className="block">
      <span className="flex text-[12.5px]">
        <span className="flex-1 text-neutral-600">{label}</span>
        <span className="tabular-nums text-neutral-400">{format ? format(value) : value}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(min < 0 ? 0 : value)}
        className="mt-1.5 h-6 w-full cursor-pointer accent-[#2F4C69]" />
    </label>
  );
}

/**
 * The canvas, sized to fit the space it has, with the overlay for the tool in
 * use drawn on top in fractions of the image (so it matches at any size).
 */
function Stage({
  px, tool, settings, start, onQuad, onCrop, marks, onPick,
}: {
  px: Px | null;
  tool: Tool | null;
  settings: EditSettings;
  start: Quad | null;
  onQuad: (q: Quad) => void;
  onCrop: (r: Rect) => void;
  /** Colour step: the grey card's box, or where she clicked. */
  marks?: { quad: Quad | null; point: Pt | null } | null;
  /** Colour step: a click on the photo samples the grey card there. */
  onPick?: (at: Pt) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { if (px && cv.current) paint(cv.current, px); }, [px]);

  const size = useMemo(() => {
    if (!px || !room.w || !room.h) return null;
    const k = Math.min(room.w / px.width, room.h / px.height);
    return { w: Math.floor(px.width * k), h: Math.floor(px.height * k) };
  }, [px, room]);

  return (
    <div ref={box} className="relative grid min-h-[280px] flex-1 place-items-center bg-neutral-100 p-4 sm:min-h-[420px]">
      {!px && <p className="text-[13px] text-neutral-400">Opening the photo…</p>}
      <div className="absolute inset-4 grid place-items-center">
        <div className="relative bg-[conic-gradient(#e8e8e8_0_25%,#fff_0_50%,#e8e8e8_0_75%,#fff_0)] bg-[length:16px_16px]"
          style={size ? { width: size.w, height: size.h } : { display: 'none' }}>
          <canvas ref={cv} className="block h-full w-full" />
          {tool === 'skew' && start && (
            <QuadOverlay quad={settings.quad || start} onChange={onQuad} />
          )}
          {(tool === 'straighten' || tool === 'crop') && <Grid fine={tool === 'straighten'} />}
          {tool === 'crop' && (
            <CropOverlay rect={settings.crop || { x: 0, y: 0, w: 1, h: 1 }} onChange={onCrop} />
          )}
          {marks && <CardMarks quad={marks.quad} point={marks.point} />}
          {onPick && (
            <button type="button" aria-label="Click on the grey card in the photo"
              className="absolute inset-0 cursor-crosshair touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-[#2F4C69]"
              onClick={(e) => onPick(fracOf(e.currentTarget, e))} />
          )}
        </div>
      </div>
    </div>
  );
}

/** The found grey card's box (dashed) and the spot sampled (a ring). */
function CardMarks({ quad, point }: { quad: Quad | null; point: Pt | null }) {
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
      {quad && (
        <>
          <polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#000" strokeOpacity="0.55"
            strokeWidth="4" vectorEffect="non-scaling-stroke" />
          <polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#FFD60A"
            strokeWidth="2.5" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
        </>
      )}
      {point && !quad && (
        <>
          <line x1={point.x} y1={point.y} x2={point.x} y2={point.y} stroke="#000" strokeWidth="20" strokeLinecap="round"
            strokeOpacity="0.5" vectorEffect="non-scaling-stroke" />
          <line x1={point.x} y1={point.y} x2={point.x} y2={point.y} stroke="#FFD60A" strokeWidth="14" strokeLinecap="round"
            vectorEffect="non-scaling-stroke" />
        </>
      )}
    </svg>
  );
}

function Grid({ fine }: { fine: boolean }) {
  const lines = fine ? [1, 2, 3, 4, 5, 6, 7].map((i) => i / 8) : [1 / 3, 2 / 3];
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
      {lines.map((v) => (
        <g key={v} stroke="rgba(255,255,255,0.75)" strokeWidth="1" vectorEffect="non-scaling-stroke">
          <line x1={v} y1={0} x2={v} y2={1} vectorEffect="non-scaling-stroke" />
          <line x1={0} y1={v} x2={1} y2={v} vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </svg>
  );
}

/** Position of a pointer as a fraction of the element it is over. */
function fracOf(el: HTMLElement, e: { clientX: number; clientY: number }): Pt {
  const r = el.getBoundingClientRect();
  return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
}

/** Arrow keys move a handle: a small step, or a big one with Shift. */
function nudge(e: React.KeyboardEvent): Pt | null {
  const step = e.shiftKey ? 0.02 : 0.004;
  const d: Record<string, Pt> = {
    ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 },
    ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step },
  };
  return d[e.key] || null;
}

function Handle({
  at, label, onMove, onNudge,
}: {
  at: Pt; label: string; onMove: (p: Pt) => void; onNudge: (d: Pt) => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <button ref={btn} type="button" aria-label={label}
      title={`${label}. Drag, or use the arrow keys.`}
      style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
      className="group absolute z-10 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full outline-none"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.current?.setPointerCapture(e.pointerId);
        btn.current?.focus();
      }}
      onPointerMove={(e) => {
        if (!btn.current?.hasPointerCapture(e.pointerId)) return;
        const surface = btn.current.parentElement;
        if (surface) onMove(fracOf(surface, e));
      }}
      onKeyDown={(e) => {
        const d = nudge(e);
        if (!d) return;
        e.preventDefault();
        onNudge(d);
      }}>
      <span className="block h-4 w-4 rounded-full border-2 border-white bg-[#2F4C69] shadow-[0_0_0_1px_rgba(0,0,0,0.35)] group-focus-visible:ring-2 group-focus-visible:ring-[#2F4C69] group-focus-visible:ring-offset-2" />
    </button>
  );
}

function QuadOverlay({ quad, onChange }: { quad: Quad; onChange: (q: Quad) => void }) {
  const move = (i: number, p: Pt) => onChange(quad.map((c, j) => (j === i ? p : c)) as Quad);
  return (
    <div className="absolute inset-0">
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
        <path fillRule="evenodd" fill="rgba(0,0,0,0.35)"
          d={`M0 0H1V1H0Z M${quad.map((p) => `${p.x} ${p.y}`).join(' L')}Z`} />
        <polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} fill="none"
          stroke="#fff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {quad.map((p, i) => (
        <Handle key={i} at={p} label={`${CORNER_NAMES[i]} corner`}
          onMove={(q) => move(i, q)}
          onNudge={(d) => move(i, { x: clamp01(p.x + d.x), y: clamp01(p.y + d.y) })} />
      ))}
    </div>
  );
}

function CropOverlay({ rect, onChange }: { rect: Rect; onChange: (r: Rect) => void }) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: Pt; rect: Rect } | null>(null);

  // Corners are moved by setting that corner and keeping the opposite one fixed.
  const corners: Pt[] = [
    { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h }, { x: rect.x, y: rect.y + rect.h },
  ];
  const setCorner = (i: number, p: Pt) => {
    const opp = corners[(i + 2) % 4];
    const left = i === 0 || i === 3, top = i === 0 || i === 1;
    const x = left ? Math.min(p.x, opp.x - MIN_CROP) : Math.max(p.x, opp.x + MIN_CROP);
    const y = top ? Math.min(p.y, opp.y - MIN_CROP) : Math.max(p.y, opp.y + MIN_CROP);
    const nx = clamp01(x), ny = clamp01(y);
    onChange({
      x: Math.min(nx, opp.x), y: Math.min(ny, opp.y),
      w: Math.abs(opp.x - nx), h: Math.abs(opp.y - ny),
    });
  };

  return (
    <div ref={surface} className="absolute inset-0">
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
        <path fillRule="evenodd" fill="rgba(0,0,0,0.45)"
          d={`M0 0H1V1H0Z M${rect.x} ${rect.y}H${rect.x + rect.w}V${rect.y + rect.h}H${rect.x}Z`} />
        <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill="none"
          stroke="#fff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div aria-hidden className="absolute cursor-move touch-none"
        style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}
        onPointerDown={(e) => {
          if (!surface.current) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { from: fracOf(surface.current, e), rect };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !surface.current) return;
          const p = fracOf(surface.current, e);
          onChange({
            ...d.rect,
            x: Math.min(1 - d.rect.w, Math.max(0, d.rect.x + p.x - d.from.x)),
            y: Math.min(1 - d.rect.h, Math.max(0, d.rect.y + p.y - d.from.y)),
          });
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }} />
      {corners.map((p, i) => (
        <Handle key={i} at={p} label={`Crop ${CORNER_NAMES[i].toLowerCase()} corner`}
          onMove={(q) => setCorner(i, q)}
          onNudge={(d) => setCorner(i, { x: p.x + d.x, y: p.y + d.y })} />
      ))}
    </div>
  );
}
