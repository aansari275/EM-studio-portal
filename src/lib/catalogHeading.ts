/**
 * The two lines at the top of the buyer page. The wordmark already says
 * Eastern Mills, so a link left on its default title never repeats the company
 * name as a headline: the buyer's own name is the headline instead. A title
 * the studio typed is kept as the headline.
 */
export function pageHeading(title: string | undefined, buyer?: string): { label: string; title: string } {
  const own = (title || '').trim();
  const who = (buyer || '').trim();
  const house = !own || /^eastern\s+mills$/i.test(own);
  if (!house) return { label: who ? `A selection for ${who}` : 'A selection', title: own };
  if (who) return { label: 'A selection for', title: who };
  return { label: 'From our studio', title: 'A selection of rugs' };
}
