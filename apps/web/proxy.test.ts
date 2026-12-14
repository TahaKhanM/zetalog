import { describe, expect, it } from 'vitest';

import { config } from './proxy';

describe('proxy config.matcher', () => {
  it('covers exactly the session-bearing routes and no public board', () => {
    expect(config.matcher).toEqual([
      '/me/:path*',
      '/account/:path*',
      '/admin/:path*',
      '/verify/:path*',
      '/signin/:path*',
      '/auth/:path*',
      '/api/:path*',
    ]);
  });
});
