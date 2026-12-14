import { request as httpRequest } from 'node:http';

import { expect, test, type Page } from '@playwright/test';

import { FULLSTACK, WEB_URL, readSupabaseEnv, type SupabaseEnv, WEB_PORT } from './local-stack';

const MAILPIT_URL = 'http://127.0.0.1:54324';

async function requestAsApex(pathname: string): Promise<{
  readonly statusCode: number | undefined;
  readonly location: string | undefined;
}> {
  return await new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: '127.0.0.1',
        port: WEB_PORT,
        path: pathname,
        headers: { host: 'zetalog.co.uk', 'x-forwarded-proto': 'https' },
      },
      (response) => {
        response.resume();
        response.once('end', () => {
          const location = response.headers.location;
          resolve({
            statusCode: response.statusCode,
            location,
          });
        });
      },
    );
    request.once('error', reject);
    request.end();
  });
}

/**
 * The most recent auth code emailed to `to`, read from Mailpit. The branded
 * templates carry the token in the subject ("Your ZetaLog … code: 123456"),
 * so the subject line is all we need.
 */
async function emailedCode(to: string, timeoutMs = 30_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    if (res.ok) {
      const body = (await res.json()) as { messages?: { Subject?: string }[] };
      const subject = body.messages?.[0]?.Subject ?? '';
      const match = /code: (\d{6,10})/.exec(subject);
      if (match?.[1] !== undefined) return match[1];
    }
    if (Date.now() > deadline) throw new Error(`no code email for ${to}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function createConfirmedUser(sb: SupabaseEnv, email: string, password: string) {
  const created = await fetch(`${sb.API_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: sb.SERVICE_ROLE_KEY,
      authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  expect(created.status).toBe(200);
  return (await created.json()) as { id: string };
}

async function continueWithEmail(page: Page, email: string): Promise<void> {
  await page.goto(`${WEB_URL}/signin`, { waitUntil: 'networkidle' });
  const field = page.getByLabel('Email');
  await field.fill(email);
  await expect(field).toHaveValue(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
}

test.describe('auth flows', () => {
  test.skip(!FULLSTACK, 'set ZL_FULLSTACK=1 with a local `supabase start` running');
  test.describe.configure({ timeout: 240_000 });

  let sb: SupabaseEnv;

  test.beforeAll(() => {
    sb = readSupabaseEnv();
  });

  test('redirects the apex host to the canonical HTTPS host without losing the URL', async () => {
    const response = await requestAsApex('/how-it-works?source=apex-test');
    expect(response.statusCode).toBe(308);
    expect(response.location).toBe('https://www.zetalog.co.uk/how-it-works?source=apex-test');
  });

  test('a confirmed user can sign in from a fresh browser without another code', async ({
    browser,
  }) => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const email = `e2e_signup_${suffix}@example.com`;
    const password = `Marble9 kettle ${suffix}`;

    const context = await browser.newContext();
    const page = await context.newPage();
    await continueWithEmail(page, email);
    await expect(page.getByText('Create your account')).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page.getByLabel('Sign-up code')).toBeVisible();
    const code = await emailedCode(email);
    await page.getByLabel('Sign-up code').fill(code);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    await page.waitForURL(`${WEB_URL}/me`);
    await expect(page.getByRole('heading', { name: 'My progress' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Account settings', exact: true })).toBeVisible();
    await context.close();

    const fresh = await browser.newContext();
    const freshPage = await fresh.newPage();
    await continueWithEmail(freshPage, email);
    await freshPage.getByLabel('Password', { exact: true }).fill(password);
    await freshPage.getByRole('button', { name: 'Sign in' }).click();

    await freshPage.waitForURL(`${WEB_URL}/me`);
    const response = await freshPage.goto(`${WEB_URL}/me`, { waitUntil: 'domcontentloaded' });
    expect(response?.status()).toBe(200);
    await expect(freshPage).toHaveURL(`${WEB_URL}/me`);
    await expect(freshPage.getByRole('heading', { name: 'My progress' })).toBeVisible();
    await fresh.close();
  });

  test('a verified university alias works but another account’s address cannot be claimed', async ({
    browser,
  }) => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const email = `e2e_alias_${suffix}@example.com`;
    const alias = `e2e_alias_${suffix}@dur.ac.uk`;
    const foreignPrimary = `e2e_other_${suffix}@dur.ac.uk`;
    const password = `Kettle drums ${suffix}`;
    const user = await createConfirmedUser(sb, email, password);
    await createConfirmedUser(sb, foreignPrimary, password);

    const inserted = await fetch(`${sb.API_URL}/rest/v1/uni_verifications`, {
      method: 'POST',
      headers: {
        apikey: sb.SERVICE_ROLE_KEY,
        authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
        'content-type': 'application/json',
        prefer: 'return=minimal',
      },
      body: JSON.stringify({
        user_id: user.id,
        email: alias,
        code_hash: 'e2e',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        verified_at: new Date().toISOString(),
      }),
    });
    expect(inserted.status).toBe(201);

    const context = await browser.newContext();
    const page = await context.newPage();
    await continueWithEmail(page, alias);
    await page.getByLabel('Password', { exact: true }).fill('not the password 1');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('p[role="alert"]')).toContainText('Wrong email or password');

    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(`${WEB_URL}/me`);
    const response = await page.goto(`${WEB_URL}/me`, { waitUntil: 'domcontentloaded' });
    expect(response?.status()).toBe(200);

    const conflict = await page.evaluate(async (foreign) => {
      const res = await fetch('/api/verify/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: foreign }),
      });
      return { status: res.status, body: (await res.json()) as unknown };
    }, foreignPrimary);
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ error: { code: 'email-taken' } });
    await context.close();
  });

  test('a wrong password and an unknown address give the same response', async () => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const email = `e2e_parity_${suffix}@example.com`;
    await createConfirmedUser(sb, email, `Parity pass ${suffix}`);

    const attempt = async (identifier: string): Promise<{ status: number; body: string }> => {
      const res = await fetch(`${WEB_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identifier, password: 'definitely wrong 99' }),
      });
      return { status: res.status, body: await res.text() };
    };

    const wrongPassword = await attempt(email);
    const unknownIdentifier = await attempt(`e2e_ghost_${suffix}@example.com`);
    expect(wrongPassword.status).toBe(401);
    expect(unknownIdentifier.status).toBe(401);
    expect(wrongPassword.body).toBe(unknownIdentifier.body);
  });
});
