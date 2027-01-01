# Deploy Forgen

Use a clean Linux build runner with Linux x86-64, glibc and Node 22.13 or later. The service machine has limited memory and no swap. Keep package installation, native compilation, verification and bundling on the runner.

## Release checklist

- [ ] Reserve the web and API domains. The examples use `studio.example.com` and `api.example.com`. Replace both with the chosen public origins.
- [ ] Verify the release checksum. For the supplied bundle, run `sha256sum -c SHA256SUMS` after extraction and before configuring the frontend. Unpack on a trusted machine and enter the directory containing `backend`, `frontend`, `configure.mjs` and `deploy`.
- [ ] Match Linux x86-64, glibc and Node 22.13 or newer, including Node 24. Validate the runtime on staging, prepare persistent storage and take a consistent backup before switching a running site.
- [ ] Set service credentials, spending limits, reservation rates, Clerk settings and the HTTPS web origin in the protected environment file. Never publish that file or expose the backend folder via the static host.
- [ ] Activate the API and validate Caddy with the real domain. Publish the configured frontend. Confirm sign-in, editing, version restore, downloads, event streaming, cross-site bearer requests and memory.

## Build and stage

Skip this section when using the supplied distribution. On the build runner, install Node 22.13 or newer and pnpm 10.34.10. Use a matching or older glibc than the target and a compiler, Python and Node headers if native compilation is needed.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm audit
pnpm verify
pnpm test
pnpm --filter @forgen/web exec playwright install --with-deps chromium webkit
pnpm test:e2e
pnpm evaluate --offline
pnpm measure
pnpm release
pnpm check:bundle
(cd release && zip -q -r ../forgen-deploy.zip .)
```

The release script bundles the locked Mastra storage adapter from its public entry point. No manual bundle edits are needed. The API uses the bundled SQLite driver on a matching Node ABI and built-in SQLite when the runtime ABI differs. If the runtime SQLite omits FTS5, the bundled libSQL engine hosts the read-only reference index in memory. The scripts rebuild the frontend in production mode after browser tests. The service contains the bundled JavaScript, native dependencies, WASM, reference previews, index and notices. Transfer the complete backend directory without installing packages on the host. Run the remaining commands from the unpacked distribution.

## Prepare the host

Install Node 22.13 or later and Caddy from trusted system packages. The service defaults to /usr/bin/node. For a custom installation set FORGEN_NODE to the absolute executable path in /etc/forgen/forgen.env, for example `FORGEN_NODE=/opt/node/bin/node`. The service account must be able to execute it outside protected home directories. As the system administrator, create the account and directories once.

```sh
useradd --system --user-group --home-dir /srv/forgen --shell /usr/sbin/nologin forgen
install -d -m 0750 -o forgen -g forgen /srv/forgen
install -d -m 0700 /etc/forgen
install -m 0600 /dev/null /etc/forgen/forgen.env
install -d -m 0755 /opt/forgen/releases
```

Set WEB_ORIGIN to `https://forgen-studio.netlify.app` for the published frontend. Set OPENROUTER_API_KEY on the service, DATA_DIR to /srv/forgen and NODE_ENV to production. Leave DATABASE_PATH unset for the default location. Check the model, spending caps and provider-side limit. OpenRouter receipts determine the charge. Rates only size reservations. Keep the environment file root-owned. The API listens on loopback. Keep Caddy's upstream port in sync.

## Clerk setup

1. Open Forgen in the Clerk Dashboard. Select the intended instance. Under User & authentication enable email sign-in with verification and enable Google under SSO connections. Development can use shared Google credentials. Keep email verification and recovery in Clerk.
2. Configure the studio origin under the instance's domain and redirect settings where available. Allow only the exact frontend origin, with the sign-in and sign-up paths `/signin` and `/signup`. Preserve deep links for their nested callback paths, `/sso-callback` and `/auth/complete`. Set WEB_ORIGIN to the same origin without a trailing slash. Use a separate local API with the local web origin for development.
3. In **API keys**, copy the publishable key into VITE_CLERK_PUBLISHABLE_KEY on the frontend. Copy the secret key into CLERK_SECRET_KEY on the API only. The service needs the secret to look up an unknown Clerk ID. The application uses the verified primary email only. It caches the mapping in SQLite and needs no webhooks.
4. Set CLERK_ISSUER to the exact HTTPS Frontend API URL shown for that instance in the dashboard's API keys or Domains page. Omit a trailing slash. This must match the token issuer. For offline signature verification copy the PEM public key from **API keys → JWT public key** into CLERK_JWT_KEY. A single line with literal `\n` separators works. Update a pinned key on signing key rotation. With no PEM, the SDK uses the secret to retrieve keys. Optionally set CLERK_JWKS_URL to the trusted public HTTPS JWKS endpoint shown for that same instance. The override fetches public keys without credentials and caches them for five minutes. A PEM takes precedence. Startup requires a PEM or secret. PEM-only deployments can serve already linked users but cannot provision users.
5. A [Development instance](https://clerk.com/docs/guides/development/managing-environments) has usage limits, a development badge and relaxed security. Use a Production instance for public workloads. That transition requires a custom domain and your own Google OAuth client credentials. Register the exact callback URI supplied by Clerk in the Google client. Test sign-in and recovery before switching traffic.

## MCP connections

Set PUBLIC_API_URL to the external API origin used by VITE_API_URL. Set MCP_PATH=/mcp and review MCP_ORIGINS. With no public API origin the production connector stays disabled. Follow the [Clerk registration and client setup guide](mcp.md) in the bundle. In the source checkout the same guide is under docs/mcp.md. Preserve DATA_DIR/.mcp-signing-key across restarts. The supplied Caddy configuration forwards MCP traffic on the API domain with streaming enabled.

## Upgrade from 0.1.1 and instance changes

Stop the service and back up the complete data directory. Remove obsolete authentication and mail settings. Startup drops old sessions, reset and verification records, password hashes and the old verification flag. It adds a unique nullable clerk_id to users. Existing local IDs, projects, versions and spend remain in place. A previously unlinked email is claimed only by a verified Clerk primary address. A different linked ID returns 409. Rollback to password authentication requires restoring the pre-upgrade snapshot.

Development and Production user IDs differ. Before switching, obtain both user lists and reconcile each existing Clerk ID with exactly one verified primary address and new ID. Manually resolve changed addresses, collisions and missing users with proof of ownership. Stop writes and take a backup. In one SQLite transaction use bound values for `UPDATE users SET clerk_id = ? WHERE id = ? AND clerk_id = ?` with the new Clerk ID, local ID and prior Clerk ID. Require exactly one changed row per approved mapping. Roll back on any mismatch. Preserve local IDs, never clear all links to force a rematch, and keep unresolved users linked to the old IDs pending review. Switch issuer, keys, allowed origins and frontend together. Confirm history, spend and access isolation with test accounts before reopening traffic.

## Upgrade from 0.1.0

Back up the databases and assets before the first restart. Preserve the existing protected environment file. Existing values override new defaults. To use the new limits, remove old overrides or set DAILY_USD=0.25, MONTHLY_USD=3 and GLOBAL_DAILY_USD=1. The new reservation defaults are INPUT_USD_PER_M=0.075 and OUTPUT_USD_PER_M=0.30. Startup adds a nullable billed_pico column to calls. Historical estimates continue to count against caps. Replace the unit file as well as the application when upgrading.

## Activate a release

Use a distinct release directory for every deployment. Retain the previous release for rollback. Run the following from the directory holding the runtime archive and deploy folder.

```sh
release=/opt/forgen/releases/$(date -u +%Y%m%d%H%M%S)
install -d -m 0755 "$release"
cp -R backend/. "$release/"
ln -s "$release" /opt/forgen/next
mv -Tf /opt/forgen/next /opt/forgen/current
install -m 0644 deploy/systemd/forgen-api.service /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/forgen-api.service
systemctl daemon-reload
systemctl enable forgen-api
systemctl restart forgen-api
systemctl status forgen-api
curl --fail http://localhost:8787/readyz
```

Point public DNS at the reverse proxy. Set FORGEN_API_HOST in Caddy's service environment or substitute the deployment's public API domain in a managed copy of the site block. Install that block beside the active Caddyfile and import it once at top level. Preserve existing sites. Caddy streams event responses and disables compression for generation, edits and stream replay. Ordinary traffic can use gzip or zstd.

```sh
install -m 0644 deploy/caddy/forgen.caddy /etc/caddy/forgen.caddy
caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile
systemctl reload caddy
```

Check /healthz and /readyz through HTTPS, a bearer request from the configured origin, and a streamed generation. Verify that a second account cannot access the first account's files. Monitor memory, queue failures, disk space and the spend ledger. Keep one process per data directory. The service marks interrupted export jobs failed at startup.

## Publish on Netlify

For an upload of the prebuilt static site, run this on the build machine from the extracted directory.

```sh
VITE_API_URL=https://api.example.com VITE_CLERK_PUBLISHABLE_KEY="${VITE_CLERK_PUBLISHABLE_KEY:?Set the publishable key}" node configure.mjs
```

Upload the contents of frontend/dist, including _redirects, _headers and the generated netlify.toml, so that index.html is at the root of the site. Configure the public API origin and publishable key together. Optionally set VITE_SITE_URL to the public HTTPS site origin for og:url. The default is `https://forgen-studio.netlify.app/`. The script rewrites metadata, the content security policy and the API proxy rules on every run. Setting VITE_API_URL and VITE_CLERK_PUBLISHABLE_KEY when running pnpm release applies this configuration and checks the staged files automatically.

From the source checkout, run pnpm smoke:predeploy before uploading and fix any failure. After uploading, run pnpm smoke https://forgen-studio.netlify.app (or your own site URL). It checks the API, library, Clerk sign-in and studio routes and exits with a nonzero status if any check fails. If the published build differs from apps/web/dist, set FORGEN_DIST_ASSETS to the published build's assets directory. For source deployments set the same public variables on Netlify. Never put a secret in a VITE_ variable. Test sign-in with tracking protection enabled. See [web deployment](../docs/web.md) for badge settings.

## Backup and rollback

Stop writes and use a consistent filesystem snapshot of the data directory including SQLite WAL files, both databases and the assets tree. Encrypt and access-control backups. Test a restore away from the live service. To roll back, stop the unit, switch the current symlink to a known release, restore its compatible snapshot if the schema changed, then restart and recheck readiness.

## Upgrade to 0.2.0

Back up the database and assets together. Verify SHA256SUMS in the extracted release before running configure.mjs. Install the new service unit and reload systemd. Keep the existing signing and provider settings. Older projects open at Standard detail and require no data conversion.

MemoryMax is 5G and MemoryHigh is 4500M. Set HEAVY_RSS_MIB to the admission threshold in MiB, default 3000. One High, Ultra or Extreme geometry job runs at a time. Game exports share that queue. Workers retire after each heavy job. The default ceiling is extreme. Set MAX_DETAIL=ultra to disable Extreme, MAX_DETAIL=high to disable both Ultra and Extreme, or MAX_DETAIL=standard to allow only Draft and Standard. Existing installations must update an explicit MAX_DETAIL=ultra to enable Extreme. Keep GLOBAL_DAILY_USD at 1 unless intentionally changing the service budget.

The default geometry output cap is 96 MiB. A game export can reach 512 MiB. Allow space for retained downloads and check proxy response limits. Check previously configured MAX_OUTPUT_BYTES values. The proxy allows 16 minutes for streaming and the longest run permits 15 minutes. Keep streaming routes uncompressed. Run pnpm measure on the build runner and check that peakMiB is below 4000 before rollout. Verify a landscape opens, switches quality and exports in full after deployment.
