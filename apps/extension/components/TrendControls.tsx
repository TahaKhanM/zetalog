import type { JSX } from 'react';

import type { TrendRange } from '../lib/store.js';

export interface ConfigOption {
  readonly fingerprint: string;
  readonly label: string;
}

interface TrendControlsProps {
  readonly configs: readonly ConfigOption[];
  readonly selectedFingerprint: string;
  readonly onSelectFingerprint: (fingerprint: string) => void;
  readonly showRange?: boolean;
  readonly range: TrendRange;
  readonly onSelectRange: (range: TrendRange) => void;
}

const RANGES: readonly TrendRange[] = [10, 25, 50, 'all'];

function rangeLabel(range: TrendRange): string {
  return range === 'all' ? 'All' : `Last ${String(range)}`;
}

export function TrendControls(props: TrendControlsProps): JSX.Element {
  const { configs, selectedFingerprint, onSelectFingerprint, range, onSelectRange } = props;
  return (
    <div className="zl-controls">
      <span className="zl-select-wrap">
        <select
          className="zl-select"
          aria-label="Configuration"
          value={selectedFingerprint}
          onChange={(event) => {
            onSelectFingerprint(event.target.value);
          }}
        >
          {configs.map((config) => (
            <option value={config.fingerprint} key={config.fingerprint}>
              {config.label}
            </option>
          ))}
        </select>
      </span>
      {props.showRange !== false && (
        <span className="zl-select-wrap">
          <select
            className="zl-select"
            aria-label="Range"
            value={String(range)}
            onChange={(event) => {
              const next = RANGES.find((option) => String(option) === event.target.value);
              if (next !== undefined) onSelectRange(next);
            }}
          >
            {RANGES.map((option) => (
              <option value={String(option)} key={String(option)}>
                {rangeLabel(option)}
              </option>
            ))}
          </select>
        </span>
      )}
    </div>
  );
}
