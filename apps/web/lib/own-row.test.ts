// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import { applyOwnRowHighlight } from './own-row';

describe('applyOwnRowHighlight', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <table><tbody>
        <tr><td><span class="player"><span class="player__name">Adam</span></span></td></tr>
        <tr><td><span class="player"><span class="player__name">Ada</span></span></td><td></td></tr>
      </tbody></table>`;
  });

  it('highlights only the matching name and returns the row for cleanup', () => {
    const { row, badgeMount } = applyOwnRowHighlight(document, 'Ada', true);
    expect(row).toBe(document.querySelector('tr:last-child'));
    expect(document.querySelectorAll('.row-self')).toHaveLength(1);
    expect(row?.classList.contains('row-self')).toBe(true);
    expect(badgeMount).toBe(row?.querySelector('.player'));
  });

  it.each([null, 'Other'])('leaves the table unchanged for %s', (name) => {
    expect(applyOwnRowHighlight(document, name, true)).toEqual({ row: null, badgeMount: null });
    expect(document.querySelector('.row-self')).toBeNull();
  });

  it.each(['chip--badge', 'uni-badge', 'chip--add'])('does not duplicate %s', (badge) => {
    document.querySelector('tr:last-child td:last-child')?.classList.add(badge);
    expect(applyOwnRowHighlight(document, 'Ada', true).badgeMount).toBeNull();
  });

  it('still highlights the viewer when the badge link is hidden', () => {
    const { row, badgeMount } = applyOwnRowHighlight(document, 'Ada', false);
    expect(row?.classList.contains('row-self')).toBe(true);
    expect(badgeMount).toBeNull();
  });
});
