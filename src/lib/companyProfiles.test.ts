import { describe, it, expect, vi } from 'vitest';

vi.mock('./firebase', () => ({ db: {}, storage: {} }));

import {
  filmFileProblem, forLink, parseCatalogProfile, profileFileProblem, profileLabel, FILM_MAX_MB, PROFILE_MAX_MB,
} from './companyProfiles';

describe('filmFileProblem', () => {
  const mb = 1024 * 1024;
  it('accepts an MP4 by type or by name', () => {
    expect(filmFileProblem({ name: 'film.mp4', type: 'video/mp4', size: mb })).toBe('');
    expect(filmFileProblem({ name: 'Film.MP4', type: '', size: mb })).toBe('');
  });
  it('refuses other formats, empty files and very large ones', () => {
    expect(filmFileProblem({ name: 'film.mov', type: 'video/quicktime', size: mb })).toMatch(/MP4/);
    expect(filmFileProblem({ name: 'film.mp4', type: 'video/mp4', size: 0 })).toMatch(/empty/);
    expect(filmFileProblem({ name: 'film.mp4', type: 'video/mp4', size: (FILM_MAX_MB + 1) * mb })).toMatch(/MB/);
  });
});

describe('the film on a link', () => {
  it('rides with the profile when there is one, and is left out when there is not', () => {
    const withFilm = forLink({ key: 'high-end', url: 'https://x/h.pdf', fileName: 'h.pdf', size: 5, film: { url: 'https://x/f.mp4', fileName: 'f.mp4', size: 9 } });
    expect(withFilm).toEqual({ key: 'high-end', url: 'https://x/h.pdf', filmUrl: 'https://x/f.mp4' });
    const without = forLink({ key: 'high-end', url: 'https://x/h.pdf', fileName: 'h.pdf', size: 5 });
    expect(without).not.toHaveProperty('filmUrl');
  });
  it('is read back only when it is an https address', () => {
    expect(parseCatalogProfile({ key: 'high-end', url: 'https://x/h.pdf', filmUrl: 'https://x/f.mp4' })).toEqual({ key: 'high-end', url: 'https://x/h.pdf', filmUrl: 'https://x/f.mp4' });
    expect(parseCatalogProfile({ key: 'high-end', url: 'https://x/h.pdf', filmUrl: 'javascript:alert(1)' })).toEqual({ key: 'high-end', url: 'https://x/h.pdf' });
  });
});

describe('the card pictures on a link', () => {
  it('ride with the profile when they exist', () => {
    const link = forLink({ key: 'programs', url: 'https://x/p.pdf', fileName: 'p.pdf', size: 5, thumbUrl: 'https://x/p-cover.jpg',
      film: { url: 'https://x/f.mp4', fileName: 'f.mp4', size: 9, posterUrl: 'https://x/f-poster.jpg' } });
    expect(link).toEqual({ key: 'programs', url: 'https://x/p.pdf', thumbUrl: 'https://x/p-cover.jpg', filmUrl: 'https://x/f.mp4', filmPosterUrl: 'https://x/f-poster.jpg' });
  });
  it('include the moving preview of the film when one was stored, and only with a film', () => {
    const link = forLink({ key: 'programs', url: 'https://x/p.pdf', fileName: 'p.pdf', size: 5,
      film: { url: 'https://x/f.mp4', fileName: 'f.mp4', size: 9, teaserUrl: 'https://x/f-teaser.mp4' } });
    expect(link).toEqual({ key: 'programs', url: 'https://x/p.pdf', filmUrl: 'https://x/f.mp4', filmTeaserUrl: 'https://x/f-teaser.mp4' });
    expect(parseCatalogProfile(link)).toEqual(link);
    expect(parseCatalogProfile({ key: 'programs', url: 'https://x/p.pdf', filmTeaserUrl: 'https://x/f-teaser.mp4' })).toEqual({ key: 'programs', url: 'https://x/p.pdf' });
  });
  it('are left out when they were never made', () => {
    const link = forLink({ key: 'programs', url: 'https://x/p.pdf', fileName: 'p.pdf', size: 5, film: { url: 'https://x/f.mp4', fileName: 'f.mp4', size: 9 } });
    expect(link).toEqual({ key: 'programs', url: 'https://x/p.pdf', filmUrl: 'https://x/f.mp4' });
  });
  it('are read back only as https addresses, and a film picture needs a film', () => {
    expect(parseCatalogProfile({ key: 'programs', url: 'https://x/p.pdf', thumbUrl: 'https://x/c.jpg', filmUrl: 'https://x/f.mp4', filmPosterUrl: 'https://x/s.jpg' }))
      .toEqual({ key: 'programs', url: 'https://x/p.pdf', thumbUrl: 'https://x/c.jpg', filmUrl: 'https://x/f.mp4', filmPosterUrl: 'https://x/s.jpg' });
    expect(parseCatalogProfile({ key: 'programs', url: 'https://x/p.pdf', thumbUrl: 'javascript:alert(1)', filmPosterUrl: 'https://x/s.jpg' }))
      .toEqual({ key: 'programs', url: 'https://x/p.pdf' });
  });
});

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
