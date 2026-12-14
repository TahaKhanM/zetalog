import { ZETAMAC_DEFAULT_SETTINGS, fingerprint } from '@zetalog/shared';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

const absoluteDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function ago(count: number, unit: string): string {
  return `${String(count)} ${unit}${count === 1 ? '' : 's'} ago`;
}

// Treat future timestamps as clock skew and show absolute dates after a week.
export function formatRelativeTime(iso: string, nowMs: number): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return '—';
  const diff = nowMs - timestamp;
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return ago(Math.floor(diff / MINUTE), 'minute');
  if (diff < DAY) return ago(Math.floor(diff / HOUR), 'hour');
  if (diff < WEEK) return ago(Math.floor(diff / DAY), 'day');
  return absoluteDate.format(timestamp);
}

/** A per-problem solve time as seconds: one decimal under 10s ("2.5s"), whole above ("13s"). */
export function formatSolveMs(ms: number): string {
  const seconds = ms < 10_000 ? Math.round(ms / 100) / 10 : ms / 1000;
  return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
}

/** The configured duration (seconds) encoded in a fingerprint, or null. */
export function parseDurationSeconds(fingerprintStr: string): number | null {
  const token = fingerprintStr.split('|').find((part) => part.startsWith('t:'));
  if (token === undefined) return null;
  const seconds = Number(token.slice(2));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

const OPERATION_SYMBOLS: readonly { prefix: string; disabled: string; symbol: string }[] = [
  { prefix: 'add:', disabled: 'add:off', symbol: '+' },
  { prefix: 'sub:', disabled: 'sub:off', symbol: '−' },
  { prefix: 'mul:', disabled: 'mul:off', symbol: '×' },
  { prefix: 'div:', disabled: 'div:off', symbol: '÷' },
];

export function configLabel(fingerprintStr: string): string {
  const duration = parseDurationSeconds(fingerprintStr);
  const durationLabel = duration === null ? '?' : `${String(duration)}s`;

  if (
    duration !== null &&
    fingerprintStr === fingerprint({ ...ZETAMAC_DEFAULT_SETTINGS, durationSeconds: duration })
  ) {
    return `Default · ${durationLabel}`;
  }

  const parts = fingerprintStr.split('|');
  const symbols = OPERATION_SYMBOLS.filter(({ prefix, disabled }) => {
    const part = parts.find((candidate) => candidate.startsWith(prefix));
    return part !== undefined && part !== disabled;
  }).map(({ symbol }) => symbol);

  const operations = symbols.length > 0 ? symbols.join(' ') : 'Custom';
  return `${operations} · ${durationLabel}`;
}
