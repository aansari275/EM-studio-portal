import { describe, it, expect } from 'vitest';
import { pageHeading } from './catalogHeading';

describe('the heading on a buyer page', () => {
  it('never repeats the company name under the wordmark', () => {
    expect(pageHeading('Eastern Mills', 'Koreman Carpets')).toEqual({ label: 'A selection for', title: 'Koreman Carpets' });
    expect(pageHeading('  eastern   mills ', 'Koreman Carpets').title).toBe('Koreman Carpets');
    expect(pageHeading('', 'Koreman Carpets').title).toBe('Koreman Carpets');
    expect(pageHeading(undefined, 'Koreman Carpets').title).toBe('Koreman Carpets');
  });
  it('keeps a title the studio typed, with the buyer above it', () => {
    expect(pageHeading('Spring handloom range', 'Koreman Carpets')).toEqual({ label: 'A selection for Koreman Carpets', title: 'Spring handloom range' });
    expect(pageHeading('Spring handloom range', '')).toEqual({ label: 'A selection', title: 'Spring handloom range' });
  });
  it('still reads well with neither a title nor a buyer', () => {
    expect(pageHeading('Eastern Mills', '')).toEqual({ label: 'From our studio', title: 'A selection of rugs' });
  });
});
