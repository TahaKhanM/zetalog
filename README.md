# ZetaLog

ZetaLog is a [Chrome extension](https://chromewebstore.google.com/detail/zetalog/bjleafpcpockiiblhkoddgomhkloaiab)
with **about 100 users**. I built the first version in July and August 2026
to find out which [Zetamac](https://arithmetic.zetamac.com/) problems slowed me down.
It records games offline and shows where I corrected an answer or spent more time than usual.

Players can also submit games to the [global and university leaderboards](https://www.zetalog.co.uk).
The server replays each answer before ranking a score.

## Follow one game through the code

The page clears the answer box as soon as a player types the correct answer.
The [recorder](apps/extension/lib/wiring.ts) captures the input before that happens,
then observes the score change. An increase marks a new problem even if the same
question appears twice in a row.

The [replay code](packages/shared/src/score.ts) solves each displayed problem and
checks both the last input and the recorded answer. Only matches earn points.
The extension and server run the same replay. The [practice analysis](packages/shared/src/analysis.ts)
uses those solves to measure median times, corrections and time spent on each operation.

The leaderboards accept only 30, 60 or 120 second games with the default settings.
A correct answer can still belong to an impossible game. For example, `91 ÷ 13 = 7`
is true, but the default generator draws its divisor from 2 through 12.
It displays `(a × b) ÷ a`, so [validation](packages/shared/src/validation/problems.ts)
checks the divisor and quotient against the two original ranges. Subtraction works
the same way with `(a + b) − a`.

### When a recording needs review

An impossible problem or a broken event timeline causes rejection. Unusual patterns
go to a review queue. Two of the statistical checks are particularly useful on
short games.

- **Operand bias.** For a uniform integer from 2 through 12, the probability of a
  draw at or below 7 is 6/11. ZetaLog computes the exact fraction for each range,
  tests each position and pools the observations across operations. Two-sided
  Hoeffding bounds account for the number of comparisons.
- **Repetition.** If the most likely problem has probability at most `p`, the chance
  of any problem appearing at least `c` times in `n` independent draws is bounded
  by `C(n,c) × p^(c−1)`. The implementation updates the bound in log space. At
  default settings `p = 1/4356`. Three identical problems cross the review
  threshold in 23 draws, but it takes four in 24.

Each statistical family uses a threshold of `10⁻⁴` under a fixed sample size and
independent draws. A real timer can stop a player after fewer difficult problems,
so the live false-positive rate is unknown. [The tests](packages/shared/src/validation/problems-attacks.test.ts)
replay 10,000 seeded games and check that every expected point survives.
[Timing and personal-best rules](packages/shared/src/validation/verdict.ts) are
heuristics. A browser under the player's control can fabricate consistent events.

### From local storage to the leaderboard

The [extension queue](apps/extension/lib/sync.ts) keeps retry schedules across
worker restarts. Removal and restoration need only a game ID, even after the raw
events have been pruned. Linking uses Chrome Identity and S256 PKCE.

[Postgres](supabase/migrations/20260806090000_extension_sessions_and_game_challenges.sql)
serialises submissions for each user, resolves duplicate game IDs before charging
the hourly quota and rechecks exceptional scores against the current personal best.
Quotas use receipt time so a delayed upload can retain its original play date.
The dashboard reads the latest 1,000 submissions for analysis and checks lifetime
bests separately when that window fills.

## Run locally

Use Node.js 24 or later and pnpm 10.30.3.

```sh
pnpm install --frozen-lockfile
pnpm verify
```

This runs formatting, lint, type checks, tests and both production builds without
service credentials. Load `apps/extension/.output/chrome-mv3` as an unpacked
extension at `chrome://extensions`. Recording works signed out.

To run the [Chromium tests](apps/extension/e2e) against local replicas, install the
browser once and run the two offline suites.

```sh
pnpm exec playwright install chromium
pnpm --filter @zetalog/extension exec playwright test e2e/extension.spec.ts e2e/link.spec.ts
```

See [local Supabase setup](supabase/README.md) for the web app, database tests and
connected account flows. [CI](.github/workflows/ci.yml) also inspects the release
ZIP and loads that same archive in Chromium.

## Privacy and security

[How recording works](https://www.zetalog.co.uk/how-it-works) · [Privacy policy](https://www.zetalog.co.uk/privacy)

Report suspected vulnerabilities [privately on GitHub](https://github.com/TahaKhanM/zetalog/security/advisories/new).
Include the affected version, impact and steps to reproduce with a test account.
Leave out credentials, user data and session tokens.
