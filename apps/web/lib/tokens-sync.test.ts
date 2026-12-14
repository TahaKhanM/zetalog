import { readFileSync } from 'node:fs';

import { palette } from '@zetalog/shared';
import { expect, it } from 'vitest';

it('uses the extension palette on the web', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
  const colours = {
    maroon: palette.maroon,
    red: palette.red,
    cream: palette.cream,
    navy: palette.navy,
    steel: palette.steelBlue,
  };
  for (const [name, hex] of Object.entries(colours)) {
    expect(css).toContain(`--color-zl-${name}: ${hex}`);
  }
});
