# Forgen

Describe it. Shape it.

Forgen turns a description into editable solid geometry. This workspace contains the React studio, the Sculta modeling engine, 62 verified reference models and the Fastify service.

## Studio

![Forgen desktop editor showing an editable rangefinder](docs/screenshots/studio.png)

| Screen | Desktop | Phone |
| --- | --- | --- |
| Start | [Landing page](docs/screenshots/landing.png) | [Prompt](docs/screenshots/landing-mobile.png) |
| Projects | [Project grid](docs/screenshots/dashboard.png) | [Mobile projects](docs/screenshots/dashboard-mobile.png) |
| References | [Library](docs/screenshots/library.png) | [Mobile library](docs/screenshots/library-mobile.png) |
| Editor | [Workspace](docs/screenshots/studio.png) | [Viewer](docs/screenshots/mobile.png) and [parameters](docs/screenshots/inspector.png) |

These 0.1.0 screenshots show local test accounts, verified geometry and deterministic provider responses. No live service is required to reproduce the browser tests.

## Architecture

```mermaid
flowchart TD
  A[React studio] --> B[Sculta worker]
  A --> C[Caddy]
  C --> D[Fastify]
  D --> E[SQLite, FTS5 and project assets]
  D --> F[Mastra and local libSQL]
  F --> G[OpenRouter]
  F --> H[Sculta worker pool]
  D --> I[Export queue]
  I --> H
```

One Node process owns the databases, workers and queue. The source of truth is an immutable Sculta-Pipe script with units, parameters and optional camera. Edits produce proposals. Accepting one, saving manually or restoring a previous version appends a child to the current head. Generated meshes and images are disposable derivatives. No model credentials are sent to the browser.

## Local setup

Use Node 22.13 or newer (including Node 24), pnpm 10.34.10 and a system with SQLite native module support. A C++ toolchain, Python and Node headers may be needed when a prebuilt native module is unavailable.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
```

Fill in the three required settings below, choose a writable local DATA_DIR and start with `pnpm dev`. The default bind address is loopback on port 8787. In a second terminal run `pnpm dev:web`. Set WEB_ORIGIN to `http://localhost:5173` and open that same origin in Chromium. Leave VITE_API_URL empty for the development proxy. Use HTTPS for non-loopback origins. The read-only gallery starts with GET /api/library. Run the checks without provider access or an environment file.

```sh
pnpm verify
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm build:web
pnpm --filter @forgen/web exec playwright install chromium
pnpm test:e2e
```

Verification re-evaluates all sources, measures them and refreshes their PNGs and index. Tests rebuild first and compare the checked-in previews against fresh renders. The provider HTTP boundary uses synthetic OpenRouter-shaped fixtures. Geometry, storage, session cookies, hashing, workflow and queue code run locally. The build produces dist/index.js, dist/worker.js, dist/library.js, browser modules, WASM, notices and the library assets. The development build resolves dependencies from the workspace. The release includes its runtime dependencies. See [installation](deploy/install.md) for the release layout.

## Configuration

Empty values select defaults. Missing required values abort startup before the listener opens.

| Setting | Meaning and default |
| --- | --- |
| WEB_ORIGIN | Required exact frontend origin without trailing slash. Use `https://forgen-studio.netlify.app` in production. |
| SESSION_SECRET | Required random signing material with at least 32 characters. Rotation invalidates cookies and email links. |
| OPENROUTER_API_KEY | Required provider credential. Keep it server-side. |
| NODE_ENV, PORT | development, 8787. The unit sets production. |
| DATA_DIR, DATABASE_PATH | /srv/forgen and forgen.db inside that directory. Mastra uses workflow.db in DATA_DIR. |
| VITE_API_URL | Public HTTPS origin of the API for a Netlify deployment. No trailing slash. |
| COOKIE_SAME_SITE | none. Requires Secure, which is always set. Choose strict or lax only for a same-site deployment. Browser third-party cookie policy can still block cross-site sessions. Prefer a shared registrable domain. |
| LLM_MODEL | deepseek/deepseek-v4.1-flash-1214 |
| INPUT_USD_PER_M, OUTPUT_USD_PER_M | 0.075 and 0.30 USD per million input and output tokens for reservations only. |
| DAILY_USD, MONTHLY_USD, GLOBAL_DAILY_USD | 0.25 USD per user per day, 3 USD per user per month and 1 USD per day across the service. Zero disables calls for that budget. |
| REQUESTS_PER_MINUTE, GENERATIONS_PER_HOUR | 120 authenticated requests per user and 12 combined generation or edit starts. |
| USER_CONCURRENCY, LOGIN_ATTEMPTS | Two active modeling or export requests per user. Eight unauthenticated account requests per IP per minute and eight login attempts per address in five minutes. |
| SESSION_POOL, EVAL_TIMEOUT_MS, MAX_OUTPUT_BYTES | Eight worker slots, 15000 ms per operation and 33554432 bytes per result. The pool retires idle workers after 90 seconds. |
| EXPORT_HOURS | 24. Expired exports and one-hour proposals are swept every ten minutes. |
| SMTP_HOST, SMTP_PORT, SMTP_FROM | Host and sender enable delivery. Port defaults to 587 with STARTTLS. Port 465 uses implicit TLS. |
| SMTP_USER, SMTP_PASS | Set both when the relay needs authentication. |

SMTP is optional. With no relay, registrations are active immediately and email-only actions return 503. No verification or reset links are logged. Enable delivery before accepting accounts that need password recovery. The verification and reset pages read tokens from URL fragments and clear them after success.

Budgets reset at UTC calendar boundaries. Before each attempt, including retries, a SQLite transaction reserves an estimate for the prompt, images and maximum output. A returned OpenRouter `usage.cost` replaces that reservation even when zero or when the reply is truncated. Receipts retain twelve decimal places in USD. Rejected client requests release the hold. Missing receipts and interrupted requests keep their estimates. Older ledger entries remain estimates. Review calls with a null `billed_pico` against provider billing. A reservation cannot guarantee the final invoice, so set a provider spending limit as well.

## Generation and review

The model receives the Sculta-Pipe grammar, extensions and verified examples. The first attempt allows 16,384 completion tokens, including at most 1,024 reasoning tokens for the initial script or 512 for edits and review. Empty or truncated answers get one retry with reasoning disabled and 24,576 completion tokens. Geometry repairs receive the actual diagnostics, numbered source and relevant library excerpts. A review may propose line edits. Repeated edits and cycles stop refinement. The best watertight result survives a failed review or the five-check limit.

## Reproduce the release checks

Use `pnpm audit` to check the lockfile. Run `pnpm evaluate --offline` to exercise the API on five prompts in each of four groups. The transport supplies known scripts and review decisions. The workflow, evaluation, saving and progress handling are real. The result in `reports/evaluation-offline.json` does not estimate model quality.

For a paid run, set OPENROUTER_API_KEY in the environment or the local .env file, verify LLM_MODEL and the caps, then run `pnpm eval:live`. The command refuses to run without a key. After every prompt, `reports/evaluation-live.json` records the iteration count, success rate, watertight rate, tokens, provider charges in USD and count of calls without prices. It exits unsuccessfully if fewer than 18 of 20 prompts produce watertight results or any charge is unknown. An estimate never counts as a billed amount. The temporary account and databases have their own ledger, the configured budgets, a 20-start limit and a higher polling allowance. The production ledger does not include evaluation charges.

Run `pnpm measure` for a repeatable four-account workload. It records process RSS in MiB and export sizes in `reports/memory.json`. It uses the same offline transport and fails at the service's 1200 MiB high-water setting. Neither command reads production projects.

## Deployment

Run `pnpm release` on a Linux x86-64 glibc build machine with Node 22.13 or newer. Run `pnpm check:bundle` to start a temporary copy outside the checkout and verify sign-up, generation and ten exports over HTTP. The service files are under `release/backend`. Follow the [deployment checklist](deploy/install.md) for the unit, Caddy, backups and rollback.

Set the exact HTTPS API origin in VITE_API_URL on Netlify. The repository build publishes `apps/web/dist`. For the prebuilt site, run `node configure.mjs` in the extracted distribution with VITE_API_URL set, then publish only `frontend/dist`. The [web guide](docs/web.md) covers cookie and origin requirements.

## Library management

Edit source JSON in `packages/library/entries`, run `pnpm verify`, inspect the previews and commit the source and generated index together. The [collection guide](packages/library/README.md) explains restricted promotion from an authorized database copy. Rebuild the release to ship changes.

## Development map

- [Studio and Netlify](docs/web.md) covers builds, browser requirements, controls and end-to-end testing.
- [API and editor handoff](docs/api.md) describes auth, streams, history, exports and failure handling.
- [Model editing](docs/engine.md) defines coordinates, node identity, transactions and source patches.
- [Collection maintenance](packages/library/README.md) covers sources, retrieval and administrator promotion.

## Licensing

Forgen is distributed under Apache-2.0. Sculta 0.6.0 is MIT licensed. Mastra core and its libSQL integration are used under Apache-2.0 with no enterprise imports. Keep LICENSE, NOTICE and the licenses in the production dependency tree with distributions.
