# Forgen

Describe it. Shape it.

Forgen turns a description into editable solid geometry. This workspace contains the React studio, the Sculta modeling engine, 120 verified reference models and the Fastify service.

See [Realism and cinematic rendering](docs/realism.md) for template calls, scanned surfaces, render controls and reproducible checks.

## Studio

Choose Model, Engineering part, Space or Landscape and a detail level before generating. Standard is the default. Open a saved model and choose **Add detail** to review a higher-detail version before committing it. The viewport shows the source triangle count for solids and streaming status for Extreme worlds.

![Tidal island in the studio](docs/screenshots/landscape.png)

![Forgen desktop editor showing an editable rangefinder](docs/screenshots/studio.png)

| Screen | Desktop | Phone |
| --- | --- | --- |
| Start | [Landing page](docs/screenshots/landing.png) | [Prompt](docs/screenshots/landing-mobile.png) |
| Projects | [Project grid](docs/screenshots/dashboard.png) | [Mobile projects](docs/screenshots/dashboard-mobile.png) |
| References | [Library](docs/screenshots/library.png) | [Mobile library](docs/screenshots/library-mobile.png) |
| Editor | [Workspace](docs/screenshots/studio.png) | [Viewer](docs/screenshots/mobile.png) and [parameters](docs/screenshots/inspector.png) |
| Game assets | [Model and triangle counts](docs/screenshots/game-export.png) | [Terrain package](docs/screenshots/terrain-package-mobile.png) |

These studio screenshots show local test accounts, verified geometry and deterministic provider responses. No live service is required to reproduce the browser tests.

## MCP connections

Use **Settings → Connect to ChatGPT / Claude** to copy the endpoint and set up clients or scoped tokens. See the [setup and tool guide](docs/mcp.md), [desktop instructions](docs/screenshots/connections.png) and [mobile token controls](docs/screenshots/create-token-mobile.png). Configure PUBLIC_API_URL and register the full endpoint in Clerk before connecting. Run `pnpm check:mcp` for protocol and tool verification or `pnpm run ci` for the complete pipeline.

## Game assets

Choose **Landscape → Extreme** for an [eight-by-eight tile world](docs/screenshots/extreme-world.png). Open **Export → Game asset** to download a terrain ZIP. The ZIP includes import instructions for Unity, Unreal and Godot. For models, choose a triangle budget, a pivot and whether to merge by material. The export dialog replaces targets with actual counts after preparing the GLB. Use **Print/CAD** for the existing solid formats.

GLB is the supported game model format. It carries named meshes, materials, UVs and collision geometry without requiring a separate FBX converter. See [Game assets](docs/game.md) for units, scene selection, masks and the vehicle controls.

## Architecture

```mermaid
flowchart TD
  A[React studio] --> B[Sculta worker]
  A --> C[Caddy]
  C --> D[Fastify]
  D --> E[SQLite, FTS5 and project assets]
  D --> F[Modeling stages and run journal]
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

Set the Clerk and provider variables below, choose a writable local DATA_DIR and start with `pnpm dev`. The default bind address is loopback on port 8787. In a second terminal run `pnpm dev:web`. Set WEB_ORIGIN to `http://localhost:5173` and open that same origin in Chromium. Leave VITE_API_URL empty for the development proxy. Use HTTPS for non-loopback origins. The read-only gallery starts with GET /api/library. Run the checks without provider access or an environment file.

```sh
pnpm verify
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm build:web
pnpm --filter @forgen/web exec playwright install chromium webkit
pnpm test:e2e
```

Verification re-evaluates all sources, measures them and refreshes their PNGs and index. Tests rebuild first and compare the checked-in previews against fresh renders. The provider HTTP boundary uses synthetic OpenRouter-shaped fixtures. Geometry, storage, RSA session verification, workflow and queue code run locally. The build produces dist/index.js, dist/worker.js, dist/library.js, browser modules, WASM, notices and the library assets. The development build resolves dependencies from the workspace. The release includes its runtime dependencies. See [installation](deploy/install.md) for the release layout.

## Configuration

Empty values select defaults. Missing required values abort startup before the listener opens.

| Setting | Meaning and default |
| --- | --- |
| WEB_ORIGIN | Required exact frontend origin without trailing slash. Use `https://forgen-studio.netlify.app` in production. |
| CLERK_ISSUER, CLERK_SECRET_KEY | Exact HTTPS Frontend API origin and backend secret for Clerk user lookup. See [installation](deploy/install.md). |
| CLERK_JWT_KEY, CLERK_JWKS_URL | Optional networkless PEM or public HTTPS key set override. |
| VITE_CLERK_PUBLISHABLE_KEY, VITE_SITE_URL | Public Clerk key and optional HTTPS site URL for sharing. |
| OPENROUTER_API_KEY | Required provider credential. Keep it server-side. |
| NODE_ENV, PORT | development, 8787. The unit sets production. |
| DATA_DIR, DATABASE_PATH | /srv/forgen and forgen.db inside that directory. The Mastra libSQL store records run status and stage timings in workflow.db inside DATA_DIR. |
| VITE_API_URL | Public HTTPS origin of the API for a Netlify deployment. No trailing slash. |
| CRITIQUE_MODEL | Optional vision model for preview reviews. Defaults to the configured generation model. |
| LLM_MODEL | deepseek/deepseek-v4.1-flash-1214 |
| INPUT_USD_PER_M, OUTPUT_USD_PER_M | 0.075 and 0.30 USD per million input and output tokens for reservations only. |
| DAILY_USD, MONTHLY_USD, GLOBAL_DAILY_USD | 0.25 USD per user per day, 3 USD per user per month and 1 USD per day across the service. Zero disables calls for that budget. |
| REQUESTS_PER_MINUTE, GENERATIONS_PER_HOUR | 120 authenticated requests per user and 12 combined generation or edit starts. |
| USER_CONCURRENCY | Two active modeling or export requests per user. |
| SESSION_POOL, EVAL_TIMEOUT_MS, MAX_OUTPUT_BYTES | Eight worker slots, a configured 15000 ms operation timeout floor and 100663296 bytes per geometry result (maximum 134217728). Game packages have a separate 512 MiB limit. The pool retires idle workers after 90 seconds. |
| MAX_DETAIL, HEAVY_RSS_MIB | extreme and 3000 MiB. High, Ultra, Extreme and game exports share one queue and use disposable workers. |
| EXPORT_HOURS | 24. Expired exports and one-hour proposals are swept every ten minutes. |


Clerk handles sign-in, verification and recovery.

Budgets reset at UTC calendar boundaries. Before each attempt, including retries, a SQLite transaction reserves an estimate for the prompt, images and maximum output. A returned OpenRouter `usage.cost` replaces that reservation even when zero or when the reply is truncated. Receipts retain twelve decimal places in USD. Rejected client requests release the hold. Missing receipts and interrupted requests keep their estimates. Older ledger entries remain estimates. Review calls with a null `billed_pico` against provider billing. A reservation cannot guarantee the final invoice, so set a provider spending limit as well.

## Generation and review

Each run uses a shared detail profile. Scene counts include every instance. The grid sizes reserve headroom for closed undersides, side faces and above-ground geometry. Estimates are planning aids. The service stops making calls if the remaining budget cannot fund another reservation.

| Level | Triangle cap | Grid points per side | Run ceiling | Time limit |
| --- | ---: | ---: | ---: | ---: |
| Draft | 20,000 | 60 | $0.005 | 150 s |
| Standard | 80,000 | 124 | $0.015 | 360 s |
| High | 250,000 | 220 | $0.04 | 660 s |
| Ultra | 500,000 | 310 | $0.08 | 900 s |
| Extreme (landscape) | 500,000 for the preview solid | 1,529 | $0.08 | 900 s |

The Extreme preview samples the full world at one-eighth resolution. Each of the 64 streamed tiles uses up to 192 × 192 samples. The full game package contains all four resolutions per tile.

Draft builds and reviews a single script. Standard and above plan dimensions, validate primary volumes and review proportions. Standard refines one group. High refines up to six groups. Ultra and Extreme refine up to eight. Refinement allows two requests in flight and validates results serially. Each failed pass gets up to two repairs. A finish pass harmonizes edges and materials. Ultra and Extreme include an enlarged part view. The final review assesses the silhouette, secondary details, fidelity and materials. If review fails, the service retains the best valid candidate.

The provider receives relevant Sculta topics and short reference excerpts. Initial reasoning is capped at 1,024 tokens and reduced for reviews. One retry disables reasoning on empty or truncated output. Responses allow up to 24,576 completion tokens within the reservation. Identical patches and cycles are rejected. Edits preserve absolute numeric requests and expose missed checks before acceptance.

## Reproduce the release checks

Use `pnpm audit` to check the lockfile. Run `pnpm evaluate --offline` to exercise the API on five prompts in each of four groups. The transport supplies known scripts and review decisions. The workflow, evaluation, saving and progress handling are real. The result in `reports/evaluation-offline.json` does not estimate model quality.

For a paid run, set OPENROUTER_API_KEY in the environment or the local .env file, verify LLM_MODEL and the caps, then run `pnpm eval:live`. The command refuses to run without a key. After every prompt, `reports/evaluation-live.json` records the iteration count, success rate, watertight rate, tokens, provider charges in USD and count of calls without prices. It exits unsuccessfully if fewer than 18 of 20 prompts produce watertight results or any charge is unknown. An estimate never counts as a billed amount. The temporary account and databases have their own ledger, the configured budgets, a 100-start limit and a higher polling allowance. The production ledger does not include evaluation charges.

Run `pnpm measure` for a repeatable four-account workload. It records process RSS in MiB and export sizes in `reports/memory.json`. It uses the same offline transport and fails at 4000 MiB, below the 4500M service high-water setting. Neither command reads production projects.

On Linux with Node 24.24.0, the offline four-account run peaked at 1,626.1 MiB during Extreme generation and export. The 2,049 × 2,049 package was 127,418,976 bytes. All 256 GLBs passed validation. Peak memory depends on the scene and runtime.

Use the same flags on both evaluation commands. For example, `pnpm evaluate --offline --suite terrain --detail ultra --limit 2 --budget 0.16` exercises two landscapes. Available suites are core (20), detail (7), terrain (4), space (3), edit (4) and game (8). The reports include stages, dropped passes, duration, peak process RSS, triangle and part counts, measured edits and GLB and STL sizes. Fixture charges test accounting only. Run `pnpm evaluate --offline --suite game` to validate the GLBs for four models and every tile in four terrain packages. The sports car runs at Ultra unless the command overrides the level. `pnpm measure` also validates the 256 GLBs in an Extreme package.

## Deployment

Run `pnpm release` on a Linux x86-64 glibc build machine with Node 22.13 or newer. Run `pnpm check:bundle` to start a temporary copy outside the checkout and verify bearer requests, generation, ten Print/CAD formats, a game GLB and a terrain package over HTTP. The service files are under `release/backend`. Follow the [deployment checklist](deploy/install.md) for the unit, Caddy, backups and rollback.

Set the exact HTTPS API origin in VITE_API_URL and the public Clerk key in VITE_CLERK_PUBLISHABLE_KEY on Netlify. The repository build publishes `apps/web/dist`. For the prebuilt site, run `node configure.mjs` in the extracted distribution with both variables set, then publish only `frontend/dist`. After publishing, run pnpm smoke with the site URL to verify the live library, API and sign-in. The [web guide](docs/web.md) covers Clerk and origin requirements.

## Library management

Edit source JSON in `packages/library/entries`, run `pnpm verify` and `pnpm render:library`, inspect the previews and commit the source and generated index together. The [collection guide](packages/library/README.md) explains restricted promotion from an authorized database copy. Rebuild the release to ship changes.

## Development map

- [Studio and Netlify](docs/web.md) covers builds, browser requirements, controls and end-to-end testing.
- [API and editor handoff](docs/api.md) describes auth, streams, history, exports and failure handling.
- [Model editing](docs/engine.md) defines coordinates, node identity, transactions and source patches.
- [Collection maintenance](packages/library/README.md) covers sources, retrieval and administrator promotion.

## Licensing

Forgen is distributed under Apache-2.0. Sculta 0.6.0 is MIT licensed. Mastra core and its libSQL integration are used under Apache-2.0 with no enterprise imports. Keep LICENSE, NOTICE and the licenses in the production dependency tree with distributions.
