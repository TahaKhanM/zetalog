import BULK_LOGOS from './uni-logos-bulk.json' with { type: 'json' };

export interface UniBrand {
  /** Chip background — the university's primary brand colour. */
  readonly bg: string;
  /** Monogram ink. */
  readonly fg: string;
  /** 1–2 letter monogram. */
  readonly monogram: string;
  readonly logo?: string;
}

/**
 * Curated official brand colours, keyed by seed slug. Sources are the
 * institutions' published visual-identity pages (UK verified 2026-07-21, US
 * verified 2026-09-03; URL per entry). Monogram ink deviates to
 * black/white/cream only where the brand's own pairing would fail AA.
 */
export const CURATED_BRANDS: Readonly<Record<string, UniBrand>> = {
  // https://www.ox.ac.uk/public-affairs/style-guide — "Oxford blue" Pantone 282
  'university-of-oxford': { bg: '#002147', fg: '#fdf0d5', monogram: 'O' },
  // https://www.cam.ac.uk/brand-resources — "Cambridge blue" with dark ink
  'university-of-cambridge': { bg: '#a3c1ad', fg: '#003049', monogram: 'C' },
  // https://www.imperial.ac.uk/brand-style-guide/ — "Imperial blue"
  'imperial-college-london': { bg: '#003e74', fg: '#ffffff', monogram: 'I' },
  // https://warwick.ac.uk/about/brand/ — "Aubergine"
  'university-of-warwick': { bg: '#3c1053', fg: '#ffffff', monogram: 'W' },
  // https://www.ucl.ac.uk/brand/ — "UCL purple"
  'university-college-london-university-of-london': {
    bg: '#500778',
    fg: '#ffffff',
    monogram: 'U',
  },
  // https://www.lse.ac.uk (brand red; black ink for AA)
  'london-school-of-economics-and-political-science-university-of-london': {
    bg: '#e32219',
    fg: '#000000',
    monogram: 'L',
  },
  // https://www.durham.ac.uk — "Palatinate purple"
  'university-of-durham': { bg: '#68246d', fg: '#ffffff', monogram: 'D' },
  // https://www.ed.ac.uk/brand — Edinburgh dark blue
  'university-of-edinburgh': { bg: '#041e42', fg: '#fdf0d5', monogram: 'E' },
  // https://www.manchester.ac.uk brand purple
  'university-of-manchester': { bg: '#660099', fg: '#ffffff', monogram: 'M' },
  // Pantone 485C per brandcolorcode.com/kings-college-london (black ink for AA)
  'king-s-college-london-university-of-london': { bg: '#e12726', fg: '#000000', monogram: 'K' },
  // Pantone 187 per bristol.ac.uk/style-guides/brand-identity
  'university-of-bristol': { bg: '#a6192e', fg: '#ffffff', monogram: 'B' },
  // PMS 2955 #003865 per gla.ac.uk/myglasgow/staff/brandtoolkit/colour
  'university-of-glasgow': { bg: '#003865', fg: '#ffffff', monogram: 'G' },
  // https://brand.mit.edu/color — MIT Red (legacy core)
  'massachusetts-institute-of-technology': {
    bg: '#750014',
    fg: '#ffffff',
    monogram: 'M',
  },
  // https://identity.stanford.edu/design-elements/color/primary-colors/ — Cardinal
  'stanford-university': { bg: '#8c1515', fg: '#ffffff', monogram: 'S' },
  // https://seas.harvard.edu/office-communications/brand-style-guide/color-palette — Harvard Crimson
  'harvard-university': { bg: '#a51c30', fg: '#ffffff', monogram: 'H' },
  // https://digital.accessibility.princeton.edu/how/design/color-contrast — Princeton Orange
  'princeton-university': { bg: '#e77500', fg: '#000000', monogram: 'P' },
  // https://brand.berkeley.edu/visual-identity/colors/ — Berkeley Blue
  'university-of-california-berkeley': { bg: '#002676', fg: '#ffffff', monogram: 'B' },
  // https://brand.cmu.edu/visual-identity/colors — Carnegie Red
  'carnegie-mellon-university': { bg: '#c41230', fg: '#ffffff', monogram: 'C' },
  // https://visualidentity.columbia.edu/content/color — Columbia Blue (black ink for AA)
  'columbia-university': { bg: '#b9d9eb', fg: '#000000', monogram: 'C' },
  // https://brand.cornell.edu/design-center/colors/ — Carnelian
  'cornell-university': { bg: '#b31b1b', fg: '#ffffff', monogram: 'C' },
  // https://yaleidentity.yale.edu/guidelines/websites — Yale Blue
  'yale-university': { bg: '#00356b', fg: '#ffffff', monogram: 'Y' },
  // https://creative.uchicago.edu/color-system/ — Maroon
  'university-of-chicago': { bg: '#800000', fg: '#ffffff', monogram: 'C' },
  // https://wagner.nyu.edu/how-we-look — NYU Violet PMS 2597
  'new-york-university': { bg: '#57068c', fg: '#ffffff', monogram: 'N' },
  // https://branding.web-resources.upenn.edu/logos-and-branding/elements-penn-logo — Penn Blue
  'university-of-pennsylvania': { bg: '#011f5b', fg: '#ffffff', monogram: 'P' },
  // https://identity.caltech.edu/colors — Caltech Orange (black ink for AA)
  'california-institute-of-technology': { bg: '#ff6c0c', fg: '#000000', monogram: 'C' },
  // https://brand.umich.edu/design-resources/colors/ — Michigan Blue + Maize
  'university-of-michigan-ann-arbor': { bg: '#00274c', fg: '#ffcb05', monogram: 'M' },
  // https://marketing.illinois.edu/visual-identity/color — Illini Orange + Illini Blue
  'university-of-illinois-urbana-champaign': {
    bg: '#ff5f05',
    fg: '#13294b',
    monogram: 'I',
  },
  // https://brand.gatech.edu/our-look/colors — Tech Gold (black ink for AA)
  'georgia-institute-of-technology': { bg: '#b39051', fg: '#000000', monogram: 'G' },
  // https://umac.utexas.edu/brand-center/ — Burnt Orange
  'the-university-of-texas-at-austin': { bg: '#bf5700', fg: '#ffffff', monogram: 'T' },
  // https://brand.ucla.edu/identity/colors — UCLA Blue
  'university-of-california-los-angeles': {
    bg: '#2774ae',
    fg: '#ffffff',
    monogram: 'U',
  },
  // https://brand.duke.edu/colors/ — Duke Navy Blue
  'duke-university': { bg: '#012169', fg: '#ffffff', monogram: 'D' },
  // https://www.washington.edu/brand/brand-elements/colors/ — Spirit Purple
  'university-of-washington': { bg: '#4b2e83', fg: '#ffffff', monogram: 'W' },
  // https://www.umkc.edu/v2/css/styles.css — KC distinguishes the two Missouri campuses.
  'university-of-missouri-kansas-city': { bg: '#04487f', fg: '#ffdd00', monogram: 'KC' },
};

// Source URLs and edited marks are documented in public/uni-logos/SOURCES.md.
const logoFiles = [
  'california-institute-of-technology.png',
  'cardiff-university.png',
  'carnegie-mellon-university.png',
  'cornell-university.png',
  'duke-university.png',
  'harvard-university.png',
  'imperial-college-london.svg',
  'king-s-college-london-university-of-london.png',
  'london-school-of-economics-and-political-science-university-of-london.png',
  'massachusetts-institute-of-technology.png',
  'princeton-university.png',
  'queen-mary-university-of-london.png',
  'stanford-university.png',
  'the-university-of-sheffield.png',
  'the-university-of-texas-at-austin.png',
  'university-college-london-university-of-london.png',
  'university-of-bath.png',
  'university-of-birmingham.png',
  'university-of-bristol.png',
  'university-of-california-berkeley.svg',
  'university-of-cambridge.png',
  'university-of-chicago.png',
  'university-of-durham.png',
  'university-of-edinburgh.svg',
  'university-of-exeter.png',
  'university-of-glasgow.png',
  'university-of-illinois-urbana-champaign.png',
  'university-of-leeds.png',
  'university-of-manchester.png',
  'university-of-michigan-ann-arbor.png',
  'university-of-missouri-kansas-city.png',
  'university-of-oxford.svg',
  'university-of-pennsylvania.png',
  'university-of-southampton.png',
  'university-of-st-andrews.png',
  'university-of-warwick.png',
  'yale-university.png',
];

export const CURATED_LOGOS: Readonly<Record<string, string>> = Object.fromEntries(
  logoFiles.map((file) => [file.slice(0, file.lastIndexOf('.')), `/uni-logos/${file}`]),
);

// Use a monogram for these slugs even when the generated manifest contains a logo.
export const BULK_LOGO_DENYLIST: ReadonlySet<string> = new Set(['university-of-nottingham']);

/** Convert HSL (deg, %, %) to #rrggbb. */
function hslToHex(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number): string => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * c)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

// At 27% lightness every hue meets AA contrast against cream.
export function fallbackColours(slug: string): { readonly bg: string; readonly fg: string } {
  return { bg: hslToHex(hashSlug(slug) % 360, 46, 27), fg: '#fdf0d5' };
}

/** Words that never carry a university's identity. */
const FILLER = new Set(['the', 'university', 'of', 'college', 'school', 'institute', 'and']);

// Use the first letter or digit of the first significant word, in the original script.
export function monogramFor(name: string): string {
  const words = name.split(/[\s,]+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  const significant = words.find((word) => !FILLER.has(word.toLowerCase())) ?? words[0];
  const initial = significant === undefined ? '?' : (/[\p{L}\p{N}]/u.exec(significant)?.[0] ?? '?');
  return initial.toUpperCase();
}

/** Deterministic small hash for fallback assignment (stable across runs). */
function hashSlug(slug: string): number {
  let hash = 5381;
  for (const char of slug) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return hash;
}

const BULK_ICONS: Readonly<Record<string, { readonly file: string } | undefined>> =
  BULK_LOGOS.icons;

export function badgeFor(slug: string, name: string): UniBrand {
  const curated = Object.hasOwn(CURATED_BRANDS, slug) ? CURATED_BRANDS[slug] : undefined;
  const base = curated ?? { ...fallbackColours(slug), monogram: monogramFor(name) };
  const mark = Object.hasOwn(CURATED_LOGOS, slug) ? CURATED_LOGOS[slug] : undefined;
  if (mark !== undefined) return { ...base, logo: mark };
  // Keep a hand-picked monogram even when the collector finds an icon.
  if (curated || BULK_LOGO_DENYLIST.has(slug)) return base;
  const logo = BULK_ICONS[slug]?.file;
  return logo === undefined ? base : { ...base, logo };
}
