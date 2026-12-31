# Connect Forgen with MCP

Use the URL in **Settings → Connect to ChatGPT / Claude**. The endpoint is the public API origin plus `MCP_PATH`. The account page also generates the client configuration and manages personal credentials.

## Deployment

Forgen runs Streamable HTTP on the existing API listener. It binds to localhost on port 8787 by default. Caddy terminates TLS and forwards the original host, the Authorization header and streamed responses. Use the supplied Caddy site block. Do not enable access logging of bearer headers, signed file paths or bodies.

| Variable | Setting |
| --- | --- |
| PUBLIC_API_URL | The external HTTPS API origin, without a path or trailing slash. Use the same origin as VITE_API_URL. In production, leaving it unset disables the connector. Development defaults to the local API origin. |
| MCP_PATH | Defaults to `/mcp`. Choose a dedicated path using letters, digits, underscores and hyphens. |
| MCP_ORIGINS | Comma-separated exact browser origins. Defaults to `https://chatgpt.com,https://claude.ai`. WEB_ORIGIN is also allowed. Native clients may omit Origin. |
| MCP_WIDGET | `on` by default. Set to `off` for PNG previews and studio links only. |
| CLERK_ISSUER | The HTTPS Frontend API origin of the same Clerk instance used by the studio. |
| CLERK_SECRET_KEY | Backend only. Required for first-time account lookup and verification of opaque OAuth tokens. |
| CLERK_JWT_KEY, CLERK_JWKS_URL | Optional PEM public key or trusted key-set endpoint. A pinned PEM takes precedence. Otherwise OAuth JWTs use the configured or issuer JWKS. |

Back up the database and data directory before the first restart. The service creates the token, job, link and audit tables automatically. Keep the generated `.mcp-signing-key` in DATA_DIR private and persistent. Replacing it while the service is stopped invalidates outstanding links.

## Clerk OAuth 2.1 setup

1. Select the studio's application and the correct production instance in Clerk. Under **Agents → MCP servers**, choose **Add MCP server** or **Get started**. Enter the complete HTTPS endpoint from Settings, including the path. Choose **Allow public clients to connect** if you want public connector clients. Add the server.
2. Under **OAuth applications → Settings → Client onboarding**, enable **Publish CIMD support** for clients with client ID metadata documents. Enable **Dynamic client registration** for clients that register dynamically. Set **Default scopes for dynamic clients** to include **profile** and save. Review any client restrictions. Registration and consent belong to Clerk.
3. On **OAuth applications → Settings**, enable **Include Audience**. Under **Authorization security**, enable **Require PKCE**. Keep consent enabled. Use the authorization code flow with S256. Configure the refresh token grace period under **Refresh tokens** if needed for client retries.
4. The client must send the full MCP URL in the OAuth `resource` parameter. Reauthorize clients after changing the URL or enabling audience claims. The server requires `profile` and a matching audience. Approving this connector grants the nine Forgen tools on the user's account, including generation and edits that consume budget. Use a scoped personal token for narrower access.
5. Check the endpoint from outside Caddy. The following commands use the same values as the server environment.

```sh
curl -i "$PUBLIC_API_URL$MCP_PATH"
curl -fsS "$PUBLIC_API_URL/.well-known/oauth-protected-resource$MCP_PATH"
curl -fsS "$CLERK_ISSUER/.well-known/oauth-authorization-server"
clerk agents mcp check "$PUBLIC_API_URL$MCP_PATH" --instance prod
```

An anonymous request should receive 401 with a Bearer challenge and a path-qualified metadata URL. Both that URL and the root `/.well-known/oauth-protected-resource` advertise Clerk. Forgen also mirrors Clerk's public authorization-server metadata at `/.well-known/oauth-authorization-server` with a five-minute cache. The issuer and authorization, token and registration URLs remain Clerk's. Confirm that registration_endpoint is present when dynamic registration is enabled.

Forgen verifies the JWT signature, access-token header type, issuer, expiry, scope and audience. Opaque access tokens are checked with Clerk's backend. Both use the same Clerk subject and verified primary-email linking as the studio. Session cookies, personal tokens and OAuth credentials are never interchangeable. Only a studio session can create or revoke personal tokens.

## Client setup

- **ChatGPT on the web**. Go to Settings → Apps (or Connectors) → Advanced settings. Enable Developer mode if permitted. Select Create app, name it Forgen, enter the MCP URL and choose OAuth. Sign in with Forgen, approve access and select the app in a chat.
- **Claude**. In Settings → Connectors → Add custom connector, enter Forgen and the URL. Save, select Connect and authorize the account. Enable the connector in the conversation.
- **Claude Code and Cursor**. Copy the ready-to-use JSON from Forgen Settings into the project's `.mcp.json` or `.cursor/mcp.json` respectively. Merge the Forgen entry into any existing mcpServers object. Restart the client and connect through `/mcp` or Cursor's MCP settings. Account or workspace policies can restrict connector access.
- **Other clients**. Use Streamable HTTP with OAuth or create a personal token in Settings. Store it in the client's secret manager. Send the token using the Authorization header with the Bearer scheme. Never commit it to a client file, put it in a URL or paste it into a chat.

Personal tokens are shown once. Read access includes metadata, usage, job status and PNG rendering. Write adds generation and edits. Export adds downloads, export-job access and the interactive model payload. Choose 30, 90 or 365 days. Up to 20 active tokens are allowed. The database stores a SHA-256 digest of 32 random bytes encoded with the token prefix. Revocation blocks new calls immediately. A running job may finish. Previously signed URLs remain usable until expiry unless the asset is deleted.

## Tools

| Name | Usage |
| --- | --- |
| generate_model | Send prompt, optional kind (model, engineering, landscape, space), detail (draft, standard, high, ultra or landscape-only extreme) and optional integer seed. The seed is sent to the provider and included in terrain instructions. Model providers can vary their output. |
| get_job | Send jobId. Poll until done or failed. Set waitSeconds to 1–15 for a long poll. Active requests with a progress token receive stage and percentage updates. Poll for the current stage, percent and estimated seconds remaining. Pass `cancel: true` with write access to stop a running generation or edit. |
| list_projects | List projects with limit and offset, newest first. Saved versions include parameters, triangle counts and expiring preview URLs. |
| get_project | Send projectId for the saved version, units, parameters, triangle counts, preview and studio link. |
| edit_model | Send projectId and instruction to save a new AI-edited version. |
| set_parameters | Send projectId and a parameters object of named numeric values within the reported bounds. Changes are evaluated together. |
| export_model | Send projectId and format. The print preset supports glb, stl, step, 3mf and obj. Use game-package for an optimized GLB or terrain-package for a tiled ZIP. The game preset also accepts glb. Optional options include budget, merge, pivot and resolution. |
| render_preview | Send projectId and an optional view of iso, front, right, top or quad. The result includes MCP PNG image content. |
| get_usage | Read USD spend and remaining daily and monthly budget. |

Generation and AI edits return projectId and jobId immediately. Supply the same requestKey and arguments for idempotent retries within seven days. Editing preserves prior versions and rejects stale saves. A restart marks interrupted generation and edit jobs failed. Export preparation waits up to 12 seconds before returning a polling handle for longer work. Completed exports and previews have signed URLs valid for 15 minutes. Poll a retained export again for a new link. Treat URLs as private. The default export retention is 24 hours.

The studio and MCP share the same user ID, model call reservations, billing ledger, concurrency slots and rate buckets. Default limits are $0.25 per day, $3 per month, 120 requests per minute and 12 generation or edit starts per hour. Service-wide limits also apply. Inspect mcp_audit for 90 days of timestamps, account IDs, credential IDs or authentication methods, actions and outcomes. The audit log excludes tool arguments and file URLs.

## Viewer and verification

Compatible MCP Apps hosts can load the bundled Three.js viewer for generate_model and get_project. The sandbox uses the host bridge to poll jobs and open studio links. Mesh bytes travel in private result metadata. A lighter mesh is preferred when available. Clients without export permission, scenes over the 6 MiB viewer limit and clients without WebGL use the PNG preview. An Extreme model shows its saved preview. Export the terrain package for the complete world.

Run `pnpm check:mcp` for an isolated Inspector-style check with real HTTP requests, an ephemeral local issuer and deterministic provider responses. The current official SDK uses the split server and Node packages for 2026-07-28 and stateless fallback for older clients. The test exercises discovery with the current client and initialization with the original @modelcontextprotocol/sdk client. It checks the nine schemas and tools, metering, account isolation, progress, all seven export formats, signed file integrity and expiry. `pnpm run ci` includes this check through `pnpm test`, then runs the gallery, browser and release checks. The browser suite includes a sandboxed viewer host and token creation and revocation. After deployment, verify a real OAuth grant from each intended client.

[Clerk MCP setup](https://clerk.com/docs/expressjs/guides/ai/mcp/build-mcp-server) · [OAuth client onboarding](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth) · [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
