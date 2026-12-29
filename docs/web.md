# Forgen web studio

## Running the client

Use the workspace commands in the root README. The app reads the root environment file through Vite. Only the API origin belongs in the public build. Keep every credential on the API host. The development proxy forwards requests under /api to the local service on port 8787. The Node build and web build have separate output directories.

The studio requires a browser with WebGL 2, module workers, WebAssembly and streaming fetch. Projects and versions live on the server. A prompt can wait in tab storage during sign-up. Returning to a project in the same tab can resume a running operation by its ID. The activity thread, scene visibility, locks and camera adjustments are local to the current workspace. Save script changes with Apply script before navigating elsewhere.

## Editor

| Action | Shortcut |
| --- | --- |
| Select, move, rotate, scale | V, G, R, S |
| Fit view | F |
| Focus the prompt | / or Ctrl or Command + K |
| Undo or redo a saved model change | Ctrl or Command + Z or Shift + Z |
| Apply the script in the editor | Ctrl or Command + Enter |

Orbit by dragging, pan with the secondary button and zoom with the wheel. The scene uses Y-up interchange coordinates in meters. The corner axes show Sculta coordinates. Transform deltas return to Z-up and model units before a source change. Rotation and scale use the selected mesh center. A new geometry evaluation runs in the local worker before each manual save. Server validation remains authoritative. A restore creates another version. Numeric reset uses the initial project value for each original parameter.

Use Scene and Parameters on tablets to switch side panels. At widths up to 680 pixels the layout prioritizes inspection, prompts and dimensions. Desktop provides the transform tools and code editor.

The WebP gallery contains studio renders made from the verified meshes. A new library ID without a bundled render uses its API preview. A project uses a gallery image only when its script matches the reference exactly. Edited versions have their own authenticated preview.

## Netlify

Use the Netlify site name `forgen-studio` for the intended origin `https://forgen-studio.netlify.app`. Connect the workspace root and use netlify.toml. The build runs pnpm build:web and publishes apps/web/dist. Set VITE_API_URL to the API's exact HTTPS origin without a path or trailing slash. Rebuild after changing it. The generated _headers file includes that origin in connect-src and img-src. Static assets use content hashes, the WASM response has the WebAssembly MIME type and the SPA fallback handles deep links.

Set WEB_ORIGIN on the API to `https://forgen-studio.netlify.app` for production. Cross-site use requires COOKIE_SAME_SITE set to none. The server issues host-only Secure and HttpOnly cookies and restricts credentialed CORS to that one origin. Browsers may block third-party cookies even with these flags. For the broadest compatibility, use HTTPS subdomains of one registrable domain for the API and web app. Configure SMTP on the API for registration verification and password recovery.

After deploying, check a direct project URL, sign-in, a credentialed session request, a worker load and an export. Keep runtime storage and backups outside the static site. See [API deployment](../deploy/install.md).

## Browser checks

Run pnpm test:e2e with ports 4173 and 8787 free. The test command builds the API and a web bundle in e2e mode. It starts two local servers using an isolated temporary database and ephemeral signing values. Only the model provider HTTP boundary uses synthetic response fixtures. These are deterministic test data. No provider access, paid requests or SMTP delivery are needed. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH only to use an existing compatible browser. Run pnpm build:web again before publishing manually because the test build targets loopback.
