import { RANKABLE_DURATIONS } from '@zetalog/shared';
import type { JSX } from 'react';

import { relativeTime } from '../lib/format.js';
import { fingerprintLabel, type PersonalBests } from '../lib/stats.js';
import type { StoredGame } from '../lib/store.js';

interface HeroProps {
  readonly latest: StoredGame | null;
  readonly isNewPersonalBest: boolean;
  readonly bests: PersonalBests;
  readonly nowMs: number;
}

export function Hero(props: HeroProps): JSX.Element {
  const { latest, isNewPersonalBest, bests, nowMs } = props;

  if (latest === null) {
    return (
      <div className="zl-hero">
        <div className="zl-hero__label">
          <span className="zl-eyebrow">Latest</span>
        </div>
        <p className="zl-hero__empty">No games yet. Play a round on Zetamac to begin.</p>
      </div>
    );
  }

  return (
    <div className="zl-hero">
      <div className="zl-hero__label">
        <span className="zl-eyebrow">Latest</span>
        {isNewPersonalBest ? <span className="zl-chip">New PB</span> : null}
      </div>
      <span
        className={`zl-num zl-hero__score${isNewPersonalBest ? ' zl-hero__score--pb' : ''}`}
        data-testid="hero-score"
      >
        {latest.verifiedScore}
      </span>
      <p className="zl-hero__meta">
        {fingerprintLabel(latest.record.settings)} ·{' '}
        <span className="zl-num">{relativeTime(latest.savedAtMs, nowMs)}</span>
      </p>

      <div className="zl-pbs">
        {RANKABLE_DURATIONS.map((duration) => {
          const best = bests[duration];
          return (
            <div className="zl-pb" key={duration}>
              <span className="zl-pb__dur">
                <span className="zl-num">{duration}</span>s best
              </span>
              {best === null ? (
                <span className="zl-num zl-pb__val zl-pb__val--empty">—</span>
              ) : (
                <span className="zl-num zl-pb__val">{best}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
