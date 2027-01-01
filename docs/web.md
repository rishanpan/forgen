# Forgen web studio

## Running the client

Use the workspace commands in the root README. The app reads the root environment file through Vite. The API origin, Clerk publishable key and optional site URL are public. Keep every credential on the API host. The development proxy forwards requests under /api to the local service on port 8787. The Node build and web build have separate output directories.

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

A prebuilt release must be configured before upload. Running node release/configure.mjs also writes the same-site /api/* proxy ahead of the SPA fallback. Run pnpm smoke:predeploy, upload the contents of release/frontend/dist, then run pnpm smoke https://forgen-studio.netlify.app. Add --screenshots followed by a directory to save screenshots. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to use an installed Chromium or Chrome.

Set WEB_ORIGIN on the API to `https://forgen-studio.netlify.app`. Set VITE_CLERK_PUBLISHABLE_KEY on Netlify. The build decodes the exact Clerk Frontend API origin and includes it in the script, connection and frame policies. Cloudflare challenges can load scripts and frames. Profile images use the Clerk image host. VITE_SITE_URL overrides the default Open Graph site URL. See [Clerk configuration](../deploy/install.md) for instance changes.

Forgen asks Clerk for a token for each private fetch, including images, GLBs, exports and resumed streams. Public previews use anonymous requests. The last consumer of a preview releases its object URL. Test a direct project URL, sign-in, a worker load, stream replay and an export with third-party cookies blocked.

### Netlify badge and HUD

Netlify injects `/.netlify/scripts/hud?variant=public` at the edge. Under **Project configuration → General → Powered by Netlify badge**, turn off the badge and save if the plan permits. Check the served HTML in a private window. Closing it in your browser affects only that browser. A private project's pre-launch toolbar is separate. Netlify documents no per-deploy switch in netlify.toml for this injection. If the plan requires the badge, the inline frame can remain blocked. Keep script-src strict. See [Netlify's badge settings](https://docs.netlify.com/manage/projects/powered-by-netlify-badge/).

## Gallery renders

Install Playwright Chromium and run `pnpm render:library` from the root after `pnpm verify`. The renderer re-evaluates missing entries, checks mesh statistics against the index and uses the viewport lighting and camera direction. It writes transparent 1440 × 1152 WebPs. Remove an outdated WebP before rerendering that model. Commit the image with the verified entry and transparent PNG.

## Browser checks

Install both browsers with `pnpm --filter @forgen/web exec playwright install --with-deps chromium webkit`. Run `pnpm test:e2e` with ports 4173, 8787 and 8788 free. The isolated .e2e build connects to a local signer and a temporary database. Each request gets a newly signed session. Provider and user lookup responses are local fixtures. Use PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH for a compatible installed browser. Production builds write to dist separately. After `pnpm release`, run `pnpm check:bundle` to verify the adapter is absent and test bearer access, configuration, generation and exports.

## Detail and viewport quality

The landing prompt preserves kind and detail through sign-in. The composer estimates the price and time of each level and accepts edits at a selected detail. Add detail raises the current level by at least one step. Review the proposed changes before accepting. Cancel stops the active request and leaves the saved head unchanged.

Open a project to load the stored GLB and saved checks. Legacy versions refresh their checks in the background. Large versions open with a lighter mesh when available. Full quality switches to the original GLB. Repeated meshes are drawn as instance groups. The status line reports the source triangle count for solids. In Extreme it reports tile readiness. A dedicated worker builds the grid once and transfers typed arrays. The viewport retains the saved proxy until all coarse tiles arrive, then replaces individual meshes as the camera moves. Closing the scene terminates the worker and disposes its GPU resources. Terrain and room parameters are grouped in the inspector by their source annotations.

Set FORGEN_SCREENSHOTS=1 when running the browser suite to refresh the desktop and phone captures in docs/screenshots.

See [Game assets](game.md) for export presets, vehicle controls and terrain import.
