import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BULK_LOGO_DENYLIST,
  CURATED_BRANDS,
  CURATED_LOGOS,
  badgeFor,
  fallbackColours,
  monogramFor,
} from './uni-brand';
import BULK_LOGOS from './uni-logos-bulk.json';

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const channel = (index: number): number => {
    const raw = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
    return raw <= 0.04045 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** WCAG contrast ratio between two #rrggbb colours (1–21, symmetric). */
function contrastRatio(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe('monogramFor', () => {
  it.each([
    ['University of Warwick', 'W'],
    ['The University of Manchester', 'M'],
    ['LSE', 'L'],
    ['"Colegio Salesianos"', 'C'],
    ['(ESIH) École Supérieure', 'E'],
    ['成均館大学校', '成'],
    ['Приазовський університет', 'П'],
  ])('chooses a meaningful initial for %s', (name, initial) => {
    expect(monogramFor(name)).toBe(initial);
  });
});

const seed = readFileSync(join(import.meta.dirname, '../../../supabase/seed.sql'), 'utf8');
const rows = [...seed.matchAll(/values \('((?:[^']|'')*)', '((?:[^']|'')*)', array\[/g)].map(
  (match) => ({
    name: (match[1] ?? '').replace(/''/g, "'"),
    slug: (match[2] ?? '').replace(/''/g, "'"),
  }),
);

const registeredSlugs = new Set(rows.map(({ slug }) => slug));

describe('every seeded university renders a legible badge', () => {
  it('checks text contrast and initials against the actual university list', () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const { slug, name } of rows) {
      const badge = badgeFor(slug, name);
      const ratio = contrastRatio(badge.bg, badge.fg);
      expect(
        ratio,
        `${slug}: ${badge.bg}/${badge.fg} = ${ratio.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        badge.monogram,
        `${slug} (${name}): monogram ${JSON.stringify(badge.monogram)}`,
      ).toMatch(/^[\p{L}\p{N}]{1,2}$/u);
      expect(badge.monogram).toBe(badge.monogram.toUpperCase());
    }
  });

  it('never leaves a university with a placeholder slug', () => {
    for (const { slug } of rows) {
      expect(slug, `placeholder slug for a university`).not.toMatch(/^university(-\d+)?$/);
    }
  });
});

describe('curated logos', () => {
  it('matches every curated image to the corresponding seeded university', () => {
    const files = readdirSync(join(import.meta.dirname, '../public/uni-logos')).filter((name) =>
      /\.(png|svg)$/.test(name),
    );
    expect(Object.keys(CURATED_LOGOS)).toHaveLength(files.length);
    for (const file of files) {
      const slug = file.replace(/\.[^.]+$/, '');
      expect(registeredSlugs.has(slug), slug).toBe(true);
      expect(badgeFor(slug, slug).logo).toBe(`/uni-logos/${file}`);
    }
    for (const slug of Object.keys(CURATED_BRANDS))
      expect(registeredSlugs.has(slug), slug).toBe(true);
  });

  it('uses a monogram for Nottingham even if a bulk logo becomes available', () => {
    const slug = 'university-of-nottingham';
    expect(BULK_LOGO_DENYLIST.has(slug)).toBe(true);
    expect(badgeFor(slug, 'University of Nottingham').logo).toBeUndefined();
  });

  it('badgeFor attaches the logo to a mapped slug without a colour entry', () => {
    const slug = 'university-of-bath';
    expect(CURATED_BRANDS[slug]).toBeUndefined();
    const badge = badgeFor(slug, 'University of Bath');
    expect(badge.logo).toBe(CURATED_LOGOS[slug]);
    expect(badge.bg).toBe(fallbackColours(slug).bg);
    expect(badge.monogram).toBe('B');
  });

  it('falls back to initials for slugs that are inherited keys', () => {
    expect(badgeFor('constructor', 'Example College')).toMatchObject({ monogram: 'E' });
    expect(badgeFor('constructor', 'Example College').logo).toBeUndefined();
  });

  it('distinguishes the Kansas City campus from Columbia', () => {
    const badge = badgeFor(
      'university-of-missouri-kansas-city',
      'University of Missouri - Kansas City',
    );
    expect(badge.logo).toBe('/uni-logos/university-of-missouri-kansas-city.png');
    expect(badge.monogram).toBe('KC');
  });

  it('respects a curated choice to show initials instead of a collected logo', () => {
    for (const slug of Object.keys(CURATED_BRANDS)) {
      if (!Object.hasOwn(CURATED_LOGOS, slug))
        expect(badgeFor(slug, slug).logo, slug).toBeUndefined();
    }
  });
});

describe('bulk-collected marks', () => {
  const icons = Object.entries(BULK_LOGOS.icons) as [string, { file: string; source: string }][];

  it('every listed logo has a file, an HTTPS source and a seeded slug', () => {
    const files = readdirSync(join(import.meta.dirname, '../public/uni-logos/bulk')).filter(
      (name) => name.endsWith('.png'),
    );
    expect(icons).toHaveLength(files.length);
    for (const [slug, icon] of icons) {
      expect(icon.file, slug).toBe(`/uni-logos/bulk/${slug}.png`);
      expect(existsSync(join(import.meta.dirname, '../public', icon.file)), slug).toBe(true);
      expect(icon.source, slug).toMatch(/^https:\/\//);
      expect(registeredSlugs.has(slug), slug).toBe(true);
    }
  });

  it('never carries a slug that is hand-curated', () => {
    for (const [slug] of icons) {
      expect(CURATED_LOGOS[slug], slug).toBeUndefined();
      expect(CURATED_BRANDS[slug], slug).toBeUndefined();
    }
  });

  it('badgeFor serves the collected mark for an uncurated slug', () => {
    const [slug, icon] = icons.find(([candidate]) => !BULK_LOGO_DENYLIST.has(candidate)) ?? [];
    expect(slug).toBeDefined();
    if (slug !== undefined && icon !== undefined) {
      expect(badgeFor(slug, slug).logo).toBe(icon.file);
    }
  });
});
