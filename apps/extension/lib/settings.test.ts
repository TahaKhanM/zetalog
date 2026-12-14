import { ZETAMAC_DEFAULT_SETTINGS } from '@zetalog/shared';
import { assert, expect, it } from 'vitest';

import { gamePageDocument } from '../test/fixtures.js';
import { settingsScript } from './selectors.js';
import { parseGameSettings } from './settings.js';

it('reads the defaults from the game page, skipping the import of init', () => {
  const doc = gamePageDocument();
  const module = doc.createElement('script');
  module.type = 'module';
  module.textContent = "import { init } from '/app.js';";
  doc.head.prepend(module);
  const script = settingsScript(doc);
  assert(script);
  expect(parseGameSettings(script)).toEqual({ ok: true, value: ZETAMAC_DEFAULT_SETTINGS });
});

const disabled = { add: false, sub: false, mul: false, div: false };

it('fills omitted ranges for disabled operations and honours a custom timer', () => {
  const result = parseGameSettings(`init(${JSON.stringify({ ...disabled, duration: 30 })})`);
  assert(result.ok);
  expect(result.value).toMatchObject({
    durationSeconds: 30,
    addEnabled: false,
    mulEnabled: false,
    addLeft: ZETAMAC_DEFAULT_SETTINGS.addLeft,
    mulRight: ZETAMAC_DEFAULT_SETTINGS.mulRight,
  });
});

it('keeps explicit ranges for subtraction and division when addition and multiplication are off', () => {
  const settings = {
    ...disabled,
    sub: true,
    div: true,
    add_left_min: 3,
    add_left_max: 30,
    add_right_min: 2,
    add_right_max: 14,
    mul_left_min: 4,
    mul_left_max: 8,
    mul_right_min: 3,
    mul_right_max: 12,
  };
  const result = parseGameSettings(`init(${JSON.stringify(settings)})`);
  assert(result.ok);
  expect(result.value.addLeft).toEqual({ min: 3, max: 30 });
  expect(result.value.mulRight).toEqual({ min: 3, max: 12 });
});

it.each([
  ['unrelated()', 'no-init-call'],
  ['init({add:true,})', 'malformed-json'],
  ['init({"add":"yes","sub":true,"mul":true,"div":true})', 'invalid-shape'],
  ['init({"add":true,"sub":false,"mul":false,"div":false})', 'missing-ranges'],
  [
    'init({"add":false,"sub":false,"mul":true,"div":false,"mul_left_min":2,"mul_left_max":12,"mul_right_min":2})',
    'missing-ranges',
  ],
  [
    'init({"add":true,"sub":false,"mul":false,"div":false,"add_left_min":100,"add_left_max":2,"add_right_min":2,"add_right_max":100})',
    'invalid-shape',
  ],
])('rejects %s', (text, reason) => {
  expect(parseGameSettings(text)).toMatchObject({ ok: false, error: { reason } });
});
