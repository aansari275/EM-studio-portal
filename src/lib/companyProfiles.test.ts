import { describe, it, expect, vi } from 'vitest';

vi.mock('./firebase', () => ({ db: {}, storage: {} }));

import { forLink, parseCatalogProfile, profileFileProblem, profileLabel, PROFILE_MAX_MB } from './companyProfiles';

describe('profileFileProblem', () => {
  const mb = 1024 * 1024;
  it('accepts a PDF by type or by name', () => {
    expect(profileFileProblem({ name: 'a.pdf', type: 'application/pdf', size: mb })).toBe('');
    expect(profileFileProblem({ name: 'Profile.PDF', type: '', size: mb })).toBe('');
  });
  it('refuses other files, empty files and very large ones', () => {
    expect(profileFileProblem({ name: 'a.pptx', type: 'application/vnd.ms-powerpoint', size: mb })).toMatch(/PDF/);
    expect(profileFileProblem({ name: 'a.pdf', type: 'application/pdf', size: 0 })).toMatch(/empty/);
    expect(profileFileProblem({ name: 'a.pdf', type: 'application/pdf', size: (PROFILE_MAX_MB + 1) * mb })).toMatch(/MB/);
  });
});

describe('parseCatalogProfile', () => {
  it('reads a stored profile', () => {
    expect(parseCatalogProfile({ key: 'programs', url: 'https://x/p.pdf', extra: 1 })).toEqual({ key: 'programs', url: 'https://x/p.pdf' });
  });
  it('drops null, unknown kinds and anything that is not an https address', () => {
    expect(parseCatalogProfile(null)).toBeUndefined();
    expect(parseCatalogProfile({ key: 'other', url: 'https://x/p.pdf' })).toBeUndefined();
    expect(parseCatalogProfile({ key: 'high-end', url: 'javascript:alert(1)' })).toBeUndefined();
  });
});

describe('what a link carries', () => {
  it('is the address only, never the segment name', () => {
    const link = forLink({ key: 'high-end', url: 'https://x/h.pdf', fileName: 'EM High End.pdf', size: 5 });
    expect(link).toEqual({ key: 'high-end', url: 'https://x/h.pdf' });
    expect(forLink(undefined)).toBeNull();
  });
  it('labels are for the studio', () => {
    expect(profileLabel('high-end')).toBe('High end and custom');
    expect(profileLabel('nope')).toBe('Company profile');
  });
});
