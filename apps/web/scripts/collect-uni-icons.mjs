#!/usr/bin/env node
// Follow the university homepage’s icon links and save the source of each badge.
// Run from apps/web with node scripts/collect-uni-icons.mjs

/* global fetch, process, Buffer, URL, AbortSignal */

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { CURATED_BRANDS, CURATED_LOGOS } from '../lib/uni-brand.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SEED_PATH = resolve(HERE, '../../../supabase/seed.sql');
const OUT_DIR = resolve(HERE, '../public/uni-logos/bulk');
const MANIFEST_PATH = resolve(HERE, '../lib/uni-logos-bulk.json');

const CONCURRENCY = 8;
const FETCH_TIMEOUT_MS = 10000;
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const TILE_PX = 64;
const MIN_SOURCE_PX = 32;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Rows from the committed seed: { name, slug, domains }. */
async function seedRows() {
  const sql = await readFile(SEED_PATH, 'utf8');
  const un = (value) => value.replace(/''/g, "'");
  return [...sql.matchAll(/values \('((?:[^']|'')*)', '((?:[^']|'')*)', array\[([^\]]*)\]/g)].map(
    (match) => ({
      name: un(match[1]),
      slug: un(match[2]),
      domains: match[3].split(',').map((domain) => un(domain.trim().slice(1, -1))),
    }),
  );
}

/** The university's most site-like domain: fewest labels, then shortest. */
function webDomain(domains) {
  return [...domains].sort(
    (a, b) => a.split('.').length - b.split('.').length || a.length - b.length,
  )[0];
}

async function fetchWithLimit(url, accept) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'user-agent': USER_AGENT, accept },
  });
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_BODY_BYTES) {
    await response.body?.cancel();
    throw new Error(`unusable response from ${url}`);
  }
  if (!response.body) throw new Error('empty response');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) throw new Error('body too large');
    chunks.push(chunk);
  }
  return { body: Buffer.concat(chunks), finalUrl: response.url || url };
}

/** Icon candidate URLs from the homepage's link tags, best first. */
function iconCandidates(html, baseUrl) {
  const candidates = [];
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = tag[0];
    const rel = /rel=["']?([^"'>]*)/i.exec(attrs)?.[1]?.toLowerCase() ?? '';
    if (!rel.includes('icon') && !rel.includes('manifest')) continue;
    const href = /href=["']?([^"' >]+)/i.exec(attrs)?.[1];
    if (href === undefined || href.startsWith('data:')) continue;
    try {
      const url = new URL(href, baseUrl).href;
      if (rel.includes('manifest')) {
        candidates.push({ url, size: 192, kind: 'manifest' });
        continue;
      }
      const declared = /sizes=["']?(\d+)/i.exec(attrs)?.[1];
      const size = declared !== undefined ? Number(declared) : rel.includes('apple') ? 180 : 32;
      candidates.push({ url, size, kind: 'icon' });
    } catch {
      // unparsable href — skip
    }
  }
  candidates.sort((a, b) => b.size - a.size);
  return candidates;
}

const WELL_KNOWN = [
  '/apple-touch-icon.png',
  '/apple-touch-icon-precomposed.png',
  '/android-chrome-192x192.png',
  '/android-chrome-512x512.png',
  '/favicon-192x192.png',
  '/favicon.png',
  '/favicon.ico',
];

function hostsFor(domain) {
  const base = domain.replace(/^www\./, '');
  return [...new Set([base, `www.${base}`, `library.${base}`])];
}

async function manifestIcons(manifestUrl) {
  try {
    const { body, finalUrl } = await fetchWithLimit(
      manifestUrl,
      'application/manifest+json,application/json,*/*',
    );
    const json = JSON.parse(body.toString('utf8'));
    const icons = Array.isArray(json.icons) ? json.icons : [];
    return icons
      .map((icon) => {
        if (typeof icon?.src !== 'string') return null;
        try {
          const size = Number(String(icon.sizes ?? '192').match(/\d+/)?.[0] ?? 192);
          return { url: new URL(icon.src, finalUrl).href, size, kind: 'icon' };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Decode, gate, and normalise one candidate into a 64px badge tile. */
async function processIcon(body) {
  const image = sharp(body, { pages: 1, density: 300 });
  const meta = await image.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const isVector = meta.format === 'svg';
  if (!isVector) {
    if (Math.min(width, height) < MIN_SOURCE_PX) throw new Error(`too small (${width}x${height})`);
    const ratio = width / height;
    if (ratio < 0.75 || ratio > 1.34) throw new Error(`not square (${width}x${height})`);
  }
  const tile = await image
    .flatten({ background: '#ffffff' })
    .resize(TILE_PX, TILE_PX, { fit: 'contain', background: '#ffffff' })
    .png({ compressionLevel: 9, palette: true })
    .toBuffer();
  const stats = await sharp(tile).stats();
  const maxStdev = Math.max(...stats.channels.map((channel) => channel.stdev));
  if (maxStdev < 8) throw new Error('flat fill / blank icon');
  return { tile, sourceWidth: width, sourceHeight: height };
}

async function collectOne(university) {
  const domain = webDomain(university.domains);
  const hosts = hostsFor(domain);
  const ranked = [];
  let lastError = 'no usable icon';

  for (const host of hosts) {
    try {
      const home = await fetchWithLimit(`https://${host}/`, 'text/html,*/*');
      const html = home.body.toString('utf8').slice(0, 512 * 1024);
      ranked.push(...iconCandidates(html, home.finalUrl));
    } catch (error) {
      lastError = error.message;
    }
    for (const path of WELL_KNOWN) {
      ranked.push({
        url: `https://${host}${path}`,
        size: path.includes('512') ? 512 : 180,
        kind: 'icon',
      });
    }
  }

  ranked.sort((a, b) => b.size - a.size);
  const seen = new Set();
  const urls = [];
  for (const candidate of ranked) {
    if (candidate.kind === 'manifest') {
      for (const icon of await manifestIcons(candidate.url)) {
        if (!seen.has(icon.url)) {
          seen.add(icon.url);
          urls.push(icon.url);
        }
      }
      continue;
    }
    if (!seen.has(candidate.url)) {
      seen.add(candidate.url);
      urls.push(candidate.url);
    }
  }

  for (const url of urls) {
    try {
      const icon = await fetchWithLimit(url, 'image/*,*/*');
      const processed = await processIcon(icon.body);
      return { ...processed, source: icon.finalUrl, domain };
    } catch {
      // try the next candidate
    }
  }
  throw new Error(lastError);
}

// Keep separate UK institutions distinct when rejecting generic CMS icons.
const institutionDomain = (domain) =>
  domain
    .split('.')
    .slice(domain.endsWith('.ac.uk') ? -3 : -2)
    .join('.');

async function loadExistingManifest() {
  const { icons } = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  if (!icons || typeof icons !== 'object' || Array.isArray(icons)) {
    throw new Error('Invalid university logo manifest');
  }
  return icons;
}

async function main() {
  const [rows, existing] = await Promise.all([seedRows(), loadExistingManifest()]);
  const curated = new Set([...Object.keys(CURATED_BRANDS), ...Object.keys(CURATED_LOGOS)]);
  const force = process.env.FORCE === '1';
  let targets = rows.filter((row) => !curated.has(row.slug));
  if (!force) {
    targets = targets.filter((row) => existing[row.slug] === undefined);
  }
  const limit = Number(process.env.LIMIT ?? 0);
  if (limit > 0) targets = targets.slice(0, limit);
  process.stderr.write(
    `Collecting icons for ${targets.length} universities (${Object.keys(existing).length} already held)…\n`,
  );

  const collected = new Map();
  const failures = [];
  let done = 0;
  const queue = [...targets];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        const university = queue.shift();
        if (university === undefined) return;
        try {
          collected.set(university.slug, await collectOne(university));
        } catch (error) {
          failures.push(`${university.slug}: ${error.message}`);
        }
        done += 1;
        if (done % 250 === 0) {
          process.stderr.write(`  ${done}/${targets.length} (${collected.size} icons)\n`);
        }
      }
    }),
  );

  // Drop icons repeated across unrelated registrable domains (CMS defaults).
  const byHash = new Map();
  for (const [slug, icon] of collected) {
    const hash = createHash('sha1').update(icon.tile).digest('hex');
    const group = byHash.get(hash) ?? [];
    group.push({ slug, domain: institutionDomain(icon.domain) });
    byHash.set(hash, group);
  }
  let generic = 0;
  for (const group of byHash.values()) {
    const domains = new Set(group.map((entry) => entry.domain));
    if (domains.size > 3) {
      for (const entry of group) collected.delete(entry.slug);
      generic += group.length;
    }
  }

  await mkdir(OUT_DIR, { recursive: true });
  const manifest = { ...existing };
  for (const slug of [...collected.keys()].sort()) {
    const icon = collected.get(slug);
    await writeFile(join(OUT_DIR, `${slug}.png`), icon.tile);
    manifest[slug] = {
      file: `/uni-logos/bulk/${slug}.png`,
      source: icon.source,
      sourceSize: `${icon.sourceWidth}x${icon.sourceHeight}`,
    };
  }
  const ordered = {};
  for (const slug of Object.keys(manifest)
    .filter((slug) => !curated.has(slug))
    .sort()) {
    ordered[slug] = manifest[slug];
  }
  const temp = `${MANIFEST_PATH}.${process.pid}.tmp`;
  await writeFile(
    temp,
    `${JSON.stringify({ collectedAt: new Date().toISOString().slice(0, 10), icons: ordered }, null, 2)}\n`,
  );
  await rename(temp, MANIFEST_PATH);
  if (failures.length) process.stderr.write(failures.sort().join('\n') + '\n');
  process.stderr.write(
    `${Object.keys(ordered).length} icons, ${generic} generic marks skipped, ${failures.length} failed\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`collect-uni-icons failed: ${error.message}\n`);
  process.exitCode = 1;
});
