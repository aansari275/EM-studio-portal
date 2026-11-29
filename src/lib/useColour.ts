import { useCallback, useMemo, useState } from 'react';
import type { Pt, Px, Quad } from './photoEdit';
import {
  REFUSAL_TEXT, atStrength, cardGains, judgeCard, matchMap, rugStats, samplePatch, NO_COLOUR,
  type AutoEstimate, type CardFix, type CardFind, type ColourOps, type LabStats, type Rgb,
} from './colourFix';

/**
 * State for the photo editor's Colour step (grey card, gentle auto, match to
 * the main photo) and the ColourOps it asks for. The maths is in colourFix.ts;
 * the panel is components/PhotoEditorColour.tsx.
 */

export interface ColourState {
  card: { fix: CardFix; point: Pt | null; quad: Quad | null; brightness: boolean } | null;
  auto: { est: AutoEstimate; strength: number } | null;
  match: { to: LabStats; strength: number } | null;
}
export const EMPTY_COLOUR: ColourState = { card: null, auto: null, match: null };
export const colourActive = (c: ColourState) => !!(c.card || (c.auto && c.auto.strength > 0) || (c.match && c.match.strength > 0));

/** The linear gains the state asks for: the card when there is one, else gentle auto at its strength. */
export function gainsOf(c: ColourState): Rgb {
  if (c.card) return cardGains(c.card.fix, c.card.brightness);
  if (c.auto) return atStrength(c.auto.est.gains, c.auto.strength);
  return [1, 1, 1];
}

/** What the card step is doing right now. */
export type ColourMode = { kind: 'idle' } | { kind: 'finding' } | { kind: 'offer'; find: CardFind } | { kind: 'pick'; message: string };

/**
 * Colour state plus the ColourOps for a photo. `subject` is the photo as the
 * result will be framed (after skew, crop and the rest), before colour: the
 * match measures this photo's rug on it.
 */
export function useColour(subject: Px | null) {
  const [state, setState] = useState<ColourState>(EMPTY_COLOUR);
  const [mode, setMode] = useState<ColourMode>({ kind: 'idle' });
  const gains = useMemo(() => gainsOf(state), [state]);
  const from = useMemo(() => (state.match && subject ? rugStats(subject, gains) : null), [state.match, subject, gains]);
  const ops: ColourOps = useMemo(() => {
    if (!colourActive(state)) return NO_COLOUR;
    return { gains, match: state.match && from ? matchMap(from, state.match.to, state.match.strength) : null };
  }, [state, gains, from]);
  const reset = useCallback(() => { setState(EMPTY_COLOUR); setMode({ kind: 'idle' }); }, []);
  return { state, setState, mode, setMode, ops, from, reset };
}
export type ColourApi = ReturnType<typeof useColour>;

/** Marks on the photo for the Colour step: the found card's box, or where she clicked. */
export function colourMarks(c: ColourApi): { quad: Quad | null; point: Pt | null } {
  if (c.mode.kind === 'offer') return { quad: c.mode.find.quad, point: null };
  if (c.mode.kind === 'pick') return { quad: null, point: null };
  return { quad: c.state.card?.quad ?? null, point: c.state.card?.point ?? null };
}

/** True while a click on the photo should sample the grey card. */
export const isPicking = (c: ColourApi) => c.mode.kind === 'pick';

/** A click on the photo while picking: sample, judge, fix or explain. `px` is the photo shown, before colour. */
export function pickAt(c: ColourApi, px: Px, at: Pt) {
  const r = judgeCard(samplePatch(px, at));
  if ('refuse' in r) { c.setMode({ kind: 'pick', message: REFUSAL_TEXT[r.refuse] }); return; }
  c.setState((s) => ({ ...s, auto: null, card: { fix: r.fix, point: at, quad: null, brightness: r.fix.suggestBrightness } }));
  c.setMode({ kind: 'idle' });
}

