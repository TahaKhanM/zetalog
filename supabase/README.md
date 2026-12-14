# Local database and web app

With Docker running, start the Supabase CLI from the repository root.
The local project ID is `zetalog`. If you have an older local stack, keep its
volumes until you have moved any development data you need.
CI uses version 2.98.2. The first start applies [migrations](migrations) and
loads [the university registry](seed.sql).

```sh
supabase start
supabase test db
cp apps/web/.env.example apps/web/.env.local
```

Fill in the URL, anonymous key and server-only service role key from the local
stack. The server also expects `EMAIL_FROM` and `RESEND_API_KEY`. Use a dummy
nonempty key when testing without university email delivery. Supabase sign-in
codes go to the local inbox on port 54324. The subjects in [config.toml](config.toml)
and the [HTML templates](templates) are checked against the
[web renderer](../apps/web/lib/email/template.ts).

```sh
pnpm --filter @zetalog/web dev
```

To link an unpacked build to this server, add
`https://<extension-id>.chromiumapp.org/zetalog-link` to
`EXTENSION_OAUTH_REDIRECT_URIS`. Build the extension with
`WXT_WEB_APP_URL=http://localhost:3000 pnpm --filter @zetalog/extension build`.
Keep the Chrome callback in the web server's allowlist. Supabase OAuth providers
use their own callback.

## Integration tests

Playwright starts the web app on port 3300 for each suite. Run them sequentially against
a disposable local database, then stop the stack.

```sh
ZL_FULLSTACK=1 pnpm --filter @zetalog/web test:e2e
ZL_FULLSTACK=1 pnpm --filter @zetalog/extension test:e2e
supabase stop
```

The [policy tests](tests) cover row-level security, badges, ranking, account
erasure and credential exchange. The retention migration requires `pg_cron`.

## Registry updates

[The generator](scripts/generate-seed.mjs) combines GB and US entries from
[Hipo](https://github.com/Hipo/university-domains-list) with academic domains from
[JetBrains swot](https://github.com/JetBrains/swot). Run
`node supabase/scripts/generate-seed.mjs` only to refresh the checked-in seed.
Review changes before applying them. Slugs identify existing universities and
their public leaderboard URLs.
