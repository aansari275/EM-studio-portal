import { useState } from 'react';
import {
  AUTO_START, CARD_CONFIDENT, MATCH_START, findGreyCard, gentleAuto, judgeCard, rugStats, sampleQuad,
  type CardFind,
} from '../lib/colourFix';
import type { Px } from '../lib/photoEdit';
import type { ColourApi } from '../lib/useColour';
import { decode, pixelsOf } from '../lib/canvasImage';
import { Spinner } from './Working';

/**
 * The Colour step of the photo editor: grey card (found or clicked), gentle
 * auto, match to the main photo. UI only; state in lib/useColour.ts, maths in
 * lib/colourFix.ts. The editor applies the resulting ColourOps before Tone,
 * on the preview and on the full size render alike.
 */

const BTN_PRIMARY = 'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-sm bg-[#2F4C69] px-4 text-[13px] font-semibold text-white disabled:opacity-60';
const BTN = 'min-h-[44px] rounded-sm border border-neutral-200 px-3 text-[12.5px] font-semibold text-neutral-800 hover:border-neutral-400 disabled:opacity-50';
const LINK = 'min-h-[32px] text-[12.5px] font-semibold text-[#2F4C69] hover:underline disabled:opacity-50';
const HEAD = 'text-[11px] font-semibold uppercase tracking-[0.1em] text-neutral-400';

export function ColourPanel({
  c, px, loadMain, disabled,
}: {
  c: ColourApi;
  /** The photo shown, before colour (framed as the result). */
  px: Px | null;
  /** The main photo of this rug, when this is not it. */
  loadMain?: () => Promise<File>;
  disabled?: boolean;
}) {
  const { state, setState, mode, setMode } = c;
  const [mainBusy, setMainBusy] = useState(false);
  const [mainError, setMainError] = useState('');

  const startCard = () => {
    if (!px) return;
    setMode({ kind: 'finding' });
    // let the spinner paint before the search takes the main thread
    setTimeout(() => {
      let find: CardFind | null = null;
      try { find = findGreyCard(px); } catch { find = null; }
      if (find && find.confidence >= CARD_CONFIDENT) setMode({ kind: 'offer', find });
      else setMode({ kind: 'pick', message: '' });
    }, 30);
  };

  const acceptFound = (find: CardFind) => {
    if (!px) return;
    const r = judgeCard(sampleQuad(px, find.quad, 0.6));
    if ('refuse' in r) { setMode({ kind: 'pick', message: 'That box did not read as grey. Click on the grey card.' }); return; }
    setState((s) => ({ ...s, auto: null, card: { fix: r.fix, point: find.centre, quad: find.quad, brightness: r.fix.suggestBrightness } }));
    setMode({ kind: 'idle' });
  };

  const runAuto = () => {
    if (!px) return;
    const est = gentleAuto(px);
    setState((s) => ({ ...s, card: null, auto: { est, strength: AUTO_START } }));
  };

  const runMatch = async () => {
    if (!loadMain || mainBusy) return;
    setMainBusy(true);
    setMainError('');
    try {
      const bmp = await decode(await loadMain());
      const to = rugStats(pixelsOf(bmp, 1000));
      bmp.close();
      setState((s) => ({ ...s, match: { to, strength: MATCH_START } }));
    } catch {
      setMainError('Could not open the main photo. Check the connection and try again.');
    } finally {
      setMainBusy(false);
    }
  };

  const off = disabled || !px;

  return (
    <div className="space-y-5 text-[12.5px] text-neutral-600">
      <section aria-labelledby="colour-card" className="space-y-2.5">
        <h3 id="colour-card" className={HEAD}>Grey card</h3>
        {mode.kind === 'idle' && !state.card && (
          <>
            <button type="button" className={BTN_PRIMARY} onClick={startCard} disabled={off}>
              Fix colour from grey card
            </button>
            <p className="text-neutral-500">Put a grey card on the floor beside the rug when you take the photo. A white or grey thing in the photo also works.</p>
          </>
        )}
        {mode.kind === 'finding' && (
          <p className="flex items-center gap-2" role="status"><Spinner /> Looking for the grey card</p>
        )}
        {mode.kind === 'offer' && (
          <div className="space-y-2 rounded-sm bg-neutral-50 px-3 py-2.5">
            <p className="font-semibold text-neutral-800" role="status">Use this grey card?</p>
            <p className="text-neutral-500">It is marked with a box on the photo.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={BTN_PRIMARY + ' !w-auto'} onClick={() => acceptFound(mode.find)} disabled={off}>Yes</button>
              <button type="button" className={BTN} onClick={() => setMode({ kind: 'pick', message: '' })} disabled={off}>Pick it myself</button>
            </div>
          </div>
        )}
        {mode.kind === 'pick' && (
          <div className="space-y-2 rounded-sm bg-neutral-50 px-3 py-2.5">
            <p className="font-semibold text-neutral-800" role="status">Click on the grey card in the photo. No card? Click on something white.</p>
            {mode.message && <p role="alert" className="font-semibold text-[#98671A]">{mode.message}</p>}
            <button type="button" className={LINK} onClick={() => setMode({ kind: 'idle' })}>Cancel</button>
          </div>
        )}
        {mode.kind === 'idle' && state.card && (
          <div className="space-y-2.5">
            <p className="text-neutral-800" aria-live="polite">Colour fixed from the grey card.</p>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5">
              <input type="checkbox" className="h-5 w-5 accent-[#2F4C69]" checked={state.card.brightness} disabled={off}
                onChange={(e) => { const brightness = e.target.checked; setState((s) => (s.card ? { ...s, card: { ...s.card, brightness } } : s)); }} />
              <span>Also fix brightness from the card</span>
            </label>
            {!state.card.fix.suggestBrightness && (
              <p className="text-neutral-500">That spot looks {state.card.fix.L > 50 ? 'very light' : 'very dark'} for a grey card, so brightness was left alone.</p>
            )}
            <div className="flex flex-wrap gap-x-4">
              <button type="button" className={LINK} onClick={() => setMode({ kind: 'pick', message: '' })} disabled={off}>Pick again</button>
              <button type="button" className={LINK} onClick={() => setState((s) => ({ ...s, card: null }))} disabled={off}>Remove grey card fix</button>
            </div>
          </div>
        )}
      </section>

      <div className="border-t border-neutral-100" />

      <section aria-labelledby="colour-auto" className="space-y-2.5">
        <h3 id="colour-auto" className={HEAD}>Gentle auto</h3>
        {state.card ? (
          <p className="text-neutral-500">Not needed. The grey card fix is in use.</p>
        ) : !state.auto ? (
          <>
            <button type="button" className={BTN + ' w-full'} onClick={runAuto} disabled={off}>Gentle auto</button>
            <p className="text-neutral-500">Only brightness and white balance. Rug colours are not boosted.</p>
          </>
        ) : (
          <>
            <Strength label="Gentle auto strength" value={state.auto.strength} disabled={off}
              onChange={(strength) => setState((s) => (s.auto ? { ...s, auto: { ...s.auto, strength } } : s))} />
            <p className="text-neutral-500">{state.auto.est.note}</p>
            <button type="button" className={LINK} onClick={() => setState((s) => ({ ...s, auto: null }))} disabled={off}>Remove gentle auto</button>
          </>
        )}
      </section>

      {loadMain && (
        <>
          <div className="border-t border-neutral-100" />
          <section aria-labelledby="colour-match" className="space-y-2.5">
            <h3 id="colour-match" className={HEAD}>Match to main photo</h3>
            {!state.match ? (
              <>
                <button type="button" className={BTN + ' flex w-full items-center justify-center gap-2'} onClick={() => void runMatch()} disabled={off || mainBusy}>
                  {mainBusy && <Spinner />} {mainBusy ? 'Reading the main photo' : 'Match to main photo'}
                </button>
                <p className="text-neutral-500">Makes the rug in this photo look like the rug in the main photo. Use it on the second and third photos.</p>
                {mainError && <p role="alert" className="text-red-600">{mainError}</p>}
              </>
            ) : (
              <>
                <Strength label="Match strength" value={state.match.strength} disabled={off}
                  onChange={(strength) => setState((s) => (s.match ? { ...s, match: { ...s.match, strength } } : s))} />
                <p className="text-neutral-500">
                  Measured on {c.from?.region === 'cutout' ? 'the cut out rug' : 'the middle of this photo'} and
                  {' '}{state.match.to.region === 'cutout' ? 'the cut out rug' : 'the middle'} of the main photo.
                </p>
                <button type="button" className={LINK} onClick={() => setState((s) => ({ ...s, match: null }))} disabled={off}>Remove match</button>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Strength({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const pct = Math.round(value * 100);
  return (
    <label className="block">
      <span className="flex text-[12.5px]">
        <span className="flex-1 text-neutral-600">{label}</span>
        <span className="tabular-nums text-neutral-400">{pct}%</span>
      </span>
      <input type="range" min={0} max={100} step={1} value={pct} disabled={disabled} aria-label={label}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        className="mt-1.5 h-6 w-full cursor-pointer accent-[#2F4C69]" />
    </label>
  );
}
