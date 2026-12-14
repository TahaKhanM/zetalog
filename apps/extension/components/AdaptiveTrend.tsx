import type { JSX } from 'react';

import { relativeTime } from '../lib/format.js';
import type { GraphMode, TrendPoint } from '../lib/stats.js';

interface AdaptiveTrendProps {
  readonly mode: GraphMode;
  readonly series: readonly TrendPoint[];
  readonly nowMs: number;
}

const SPARK_WIDTH = 324;
const SPARK_HEIGHT = 44;
const CHART_WIDTH = 324;
const CHART_HEIGHT = 120;

interface Plot {
  readonly line: string;
  readonly area: string;
  readonly dots: readonly { readonly x: number; readonly y: number }[];
  readonly min: number;
  readonly max: number;
}

function plot(series: readonly TrendPoint[], width: number, height: number, pad: number): Plot {
  let min = Infinity;
  let max = -Infinity;
  for (const { score } of series) {
    min = Math.min(min, score);
    max = Math.max(max, score);
  }
  const span = max - min;
  const count = series.length;
  const xAt = (i: number): number =>
    count === 1 ? width / 2 : (i / (count - 1)) * (width - pad * 2) + pad;
  const yAt = (score: number): number =>
    span === 0 ? height / 2 : height - pad - ((score - min) / span) * (height - pad * 2);

  const dots = series.map((point, i) => ({ x: xAt(i), y: yAt(point.score) }));
  const line = dots
    .map((dot, i) => `${i === 0 ? 'M' : 'L'}${dot.x.toFixed(1)} ${dot.y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L${xAt(count - 1).toFixed(1)} ${String(height)} L${xAt(0).toFixed(1)} ${String(height)} Z`;
  return { line, area, dots, min, max };
}

export function AdaptiveTrend(props: AdaptiveTrendProps): JSX.Element {
  const { mode, series, nowMs } = props;

  if (series.length === 0) {
    return <p className="zl-trend__empty">No games on this configuration yet.</p>;
  }
  if (mode === 'list') {
    const recentFirst = [...series].reverse();
    return (
      <div className="zl-trend__list" data-testid="trend-list">
        {recentFirst.map((point, i) => (
          <div className="zl-trend__row" key={`${String(point.at)}-${String(i)}`}>
            <span className="zl-num zl-trend__row-score">{point.score}</span>
            <span className="zl-num zl-trend__row-time">{relativeTime(point.at, nowMs)}</span>
          </div>
        ))}
      </div>
    );
  }

  if (mode === 'sparkline') {
    const geo = plot(series, SPARK_WIDTH, SPARK_HEIGHT, 4);
    return (
      <div data-testid="trend-sparkline">
        <svg
          className="zl-spark"
          viewBox={`0 0 ${String(SPARK_WIDTH)} ${String(SPARK_HEIGHT)}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Score sparkline"
        >
          <path className="zl-spark__line" d={geo.line} />
        </svg>
        <div className="zl-spark__caps">
          <span className="zl-num">min {geo.min}</span>
          <span className="zl-num">max {geo.max}</span>
        </div>
      </div>
    );
  }

  const geo = plot(series, CHART_WIDTH, CHART_HEIGHT, 10);
  const last = geo.dots.at(-1);
  return (
    <svg
      className="zl-chart"
      viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
      role="img"
      aria-label="Score chart"
      data-testid="trend-chart"
    >
      <path className="zl-chart__area" d={geo.area} />
      <path className="zl-chart__line" d={geo.line} />
      {last === undefined ? null : (
        <circle className="zl-chart__dot" cx={last.x} cy={last.y} r={2.5} />
      )}
      <text className="zl-chart__axis" x={2} y={12}>
        {geo.max}
      </text>
      <text className="zl-chart__axis" x={2} y={CHART_HEIGHT - 4}>
        {geo.min}
      </text>
    </svg>
  );
}
