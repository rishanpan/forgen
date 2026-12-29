# Deploy Forgen

Use a clean Linux build runner with Linux x86-64, glibc and Node 22.13 or later. The service machine has limited memory and no swap. Keep package installation, native compilation, verification and bundling on the runner.

## Release checklist

- [ ] Reserve the web and API domains. The examples use `studio.example.com` and `api.example.com`. Replace both with the chosen public origins.
- [ ] Verify the release checksum. For the supplied bundle, run `sha256sum -c SHA256SUMS` after extraction and before configuring the frontend. Unpack on a trusted machine and enter the directory containing `backend`, `frontend`, `configure.mjs` and `deploy`.
- [ ] Match Linux x86-64, glibc and Node 22.13 or newer, including Node 24. Validate the runtime on staging, prepare persistent storage and take a consistent backup before switching a running site.
- [ ] Set service credentials, spending limits, reservation rates, SMTP settings and the HTTPS web origin in the protected environment file. Never publish that file or expose the backend folder via the static host.
- [ ] Activate the API and validate Caddy with the real domain. Publish the configured frontend. Confirm sign-in, editing, version restore, downloads, event streaming, cookie behavior and memory.

## Build and stage

Skip this section when using the supplied distribution. On the build runner, install Node 22.13 or newer and pnpm 10.34.10. Use a matching or older glibc than the target and a compiler, Python and Node headers if native compilation is needed.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm audit
pnpm verify
pnpm test
pnpm --filter @forgen/web exec playwright install chromium
pnpm test:e2e
pnpm evaluate --offline
pnpm measure
pnpm release
pnpm check:bundle
(cd release && zip -q -r ../forgen-deploy.zip .)
```

The release script bundles the locked Mastra packages directly from their public entry points. No manual bundle edits are needed. The API uses the bundled SQLite driver on a matching Node ABI and built-in SQLite when the runtime ABI differs. The scripts rebuild the frontend in production mode after browser tests. The service contains the bundled JavaScript, native dependencies, WASM, reference previews, index and notices. Transfer the complete backend directory without installing packages on the host. Run the remaining commands from the unpacked distribution.

## Prepare the host

Install Node 22.13 or later and Caddy from trusted system packages. The service defaults to /usr/bin/node. For a custom installation set FORGEN_NODE to the absolute executable path in /etc/forgen/forgen.env, for example `FORGEN_NODE=/opt/node/bin/node`. The service account must be able to execute it outside protected home directories. As the system administrator, create the account and directories once.

```sh
useradd --system --user-group --home-dir /srv/forgen --shell /usr/sbin/nologin forgen
install -d -m 0750 -o forgen -g forgen /srv/forgen
install -d -m 0700 /etc/forgen
install -m 0600 /dev/null /etc/forgen/forgen.env
install -d -m 0755 /opt/forgen/releases
```

Set WEB_ORIGIN to `https://studio.example.com` for the production frontend. Use environment.example as the variable list. Set SESSION_SECRET to at least 32 random characters, OPENROUTER_API_KEY to the provider credential, DATA_DIR to /srv/forgen and NODE_ENV to production. Leave DATABASE_PATH unset to use the data directory. Use COOKIE_SAME_SITE=none for cross-site requests. Set the model identifier and review the spending caps. OpenRouter usage.cost determines the charge. Input and output rates only size reservations. Only VITE_API_URL belongs on the frontend. Keep the environment file root-owned. Use production mode and store mutable files under /srv/forgen. Set a separate provider-side spend limit. Configure SMTP and validate sender delivery before enabling account recovery. The API listens on loopback only. If the port changes, update the upstream accordingly.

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

Check /healthz and /readyz through HTTPS, a credentialed request from the configured origin, and a streamed generation. Verify that a second account cannot access the first account's files. Monitor memory, queue failures, disk space and the spend ledger. Keep one process per data directory. The service marks interrupted export jobs failed at startup.

## Publish on Netlify

For an upload of the prebuilt static site, run this on the build machine from the extracted directory.

```sh
VITE_API_URL=https://api.example.com node configure.mjs
```

Upload only `frontend/dist`. The configuration step writes the public API origin to the HTML and restricts the image and connection policies to that origin. Until configured, the site uses same-origin requests. For a source deployment use the root Netlify configuration and set VITE_API_URL in the build environment. Both paths require WEB_ORIGIN to match the actual web origin exactly. Cross-site sessions need Secure cookies with SameSite set to none. Test browser tracking protection before release. Where possible serve the API and app on subdomains of one registrable domain.

## Backup and rollback

Stop writes and use a consistent filesystem snapshot of the data directory including SQLite WAL files, both databases and the assets tree. Encrypt and access-control backups. Test a restore away from the live service. To roll back, stop the unit, switch the current symlink to a known release, restore its compatible snapshot if the schema changed, then restart and recheck readiness.
