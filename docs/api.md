# HTTP contract for the studio

Use the schemas and exported types in packages/shared/src/index.ts. Timestamps are Unix milliseconds. IDs are UUIDs, except library slugs. All request bodies are JSON. Error responses have an error string. Invalid input returns 400, authentication failures 401, origin or email verification failures 403, missing or inaccessible records 404, stale heads 409, excessive payloads 413, geometry failures 422 and limits 429. Server errors omit stack traces.

## Sessions

Use the Clerk session token from `getToken()` in the Authorization header with the Bearer scheme for each private request. Keep it out of storage, URLs, logs and errors. Public library reads and health probes are anonymous. Only WEB_ORIGIN is allowed. The API verifies issuer, authorized party, signature and expiry. A new Clerk ID needs a verified primary email. A conflicting link returns 409. The first request links or creates a local owner in a transaction. Later requests use the local mapping.

| Method and path | Request and result |
| --- | --- |
| GET /api/usage | Daily and monthly totals (daily, monthly) include estimates. dailyRemaining and monthlyRemaining are in USD. Monthly billed is the sum of provider receipts, estimated covers calls without receipts, and unpriced counts those calls. promptTokens and completionTokens are monthly counts. |

## Projects and history

The table uses P for /api/projects/:id. Lists accept limit from 1 through 100 and zero-based offset. The default page contains 50 items.

| Method and path | Request and result |
| --- | --- |
| GET /api/projects | ProjectCard array with updatedAt, preview, stats and an optional matching library reference. |
| POST /api/projects | name. Creates a project with a null head. |
| GET P | Project with id, name, head and createdAt. |
| PATCH P | name. Returns the updated project. |
| POST P/duplicate | Optional name. Copies the current snapshot into an independent history. |
| DELETE P | Deletes project data and derivatives. Returns 204. |
| POST P/versions | script with optional units, label, parentId and camera. Returns the validated Version. |
| GET P/versions | Newest-first history summaries with id, projectId, parentId, label, origin, createdAt, glb and preview. |
| GET P/versions/:key | Complete Version including script, metadata, stats and authenticated asset URLs. |
| GET P/versions/:key/glb or /preview | Binary GLB or PNG. Use a bearer-authenticated fetch to load either URL. |
| POST P/versions/:key/restore | Optional current parentId. Appends a new version from the selected source. |
| GET P/compare | Query from and to version UUIDs. Returns a unified diff. |

Always send the displayed head as parentId when writing. A stale proposal cannot be applied. On 409 keep the working text, retrieve the new head and offer a comparison. Camera holds position and target triplets and a positive zoom. Parameters and stats are computed server-side.

## Generation and edits

POST P/generate accepts prompt, kind (model, space, landscape or engineering), detail (draft, standard, high, ultra or extreme for landscapes), optional image, label, parentId and camera. Defaults are model and standard, including for historical metadata. POST P/versions accepts the same kind and detail values. Manual changes inherit the preceding version unless explicitly overridden. The optional budget field on generate or edit lowers the per-run USD ceiling. Requests over MAX_DETAIL return 422. GET P/versions/:key/lod returns a lighter GLB when metadata.lod is true. The original GLB remains available for downloads. The image must be a PNG, JPEG or WebP data URL with at most 2 MiB of decoded data, at most 8192 pixels on either side and at most 16,777,216 pixels. Container and dimension checks do not decode the entire image. Prompts and edit instructions are limited to 6000 characters. Scripts are limited to 512 KiB in UTF-8. The JSON body limit is 5 MiB.

Blockout allows five attempts. Each scoped detail pass has at most two repairs. A missing or truncated reply may trigger a single separately metered retry per provider request. Review can end with approval, no new edits or a fallback to an earlier watertight candidate. A done event confirms a validated model. It does not guarantee visual approval. With no valid candidate the run fails without creating a version.

Read the POST with streaming fetch. Check HTTP status first. Decode UTF-8 incrementally, split complete events on blank lines, ignore comment heartbeats and parse each data field as ProgressEvent. Event names use hyphens for spaces. The step values are planning, retrieving references, layout, blockout, proportions, detailing, pass dropped, finishing, close-up, building, checking, reviewing preview, refining, done and failed. Intermediate events can repeat with a one-based iteration. Done includes version. Failed includes error. A truncated stream has unknown outcome, so refresh the head before retrying. Without a runId, closing the connection cancels further provider requests.

POST P/edit accepts instruction, detail,  optional part name, parameters as numeric values keyed by name, parentId, label and camera. Returns a Proposal with script, diff, metadata, preview URL, parentId, stats and checks. Each check has a label and an applied boolean. Show incomplete proposals as partial changes and ask for explicit acceptance. A run without a verified change returns 422 or a failed event. The preview is at GET P/proposals/:key/preview. POST an empty object to P/proposals/:key/accept for a new Version or P/proposals/:key/reject for 204. Proposals expire in one hour. Only accepted or successfully saved changes appear in the timeline.

DELETE P/runs/:key cancels a running request for its owner. Include a runId for cancellable work. An edit instruction beginning with “Add detail” and a higher detail level requests a staged refinement proposal.

Both POST requests accept an optional UUID runId. With that field, edits also stream progress and the final done event contains proposal. Without it, edits retain the original JSON response. The generation endpoint always streams. Events carry sequential numeric IDs. To reconnect use GET P/runs/:key?after=N with the same project, user and runId, where N is the last complete event ID or zero. The token is checked when the stream opens. Its expiry does not close an established connection. Obtain a fresh token before each replay. A new subscriber takes over the stream. The server keeps detached work alive for 90 seconds and stores completed events in memory for three minutes. Restarts clear the replay buffer. Refresh the project head after a missing stream before starting new work.

## Exports and public routes

POST P/export accepts format, optional versionId, scene or part, units, view, size and transparent. Choose one part by name or omit part for the scene. Supported formats are glb, gltf, stl, obj, 3mf, step, ply, usdz, svg and png. PNG supports quad, front, right, top and iso at 64 to 2048 pixels. Poll GET P/exports/:key after the 202 Job response. Back off from one to five seconds while queued or running. On done, fetch the download URL with a fresh bearer header. Failed jobs carry an error. Jobs in progress at restart become failed.

For the Game asset preset send a scene export with a game object. The server loads the project version under the authenticated owner. Use the same job and download endpoints as a Print/CAD export. ZIP requires a landscape directive. Extreme uses ZIP for game assets.

```json
{"format":"glb","scene":true,"game":{"pivot":"base","merge":false,"budget":20000}}
```

```json
{"format":"zip","scene":true,"game":{"resolution":2049}}
```

Budget accepts 5000, 20000, 100000 or 0 for unlimited. Pivot accepts base or center. Resolution accepts 513, 1025, 2049 or 4097. Defaults are a base pivot, separate parts, 20000 triangles and a 1025 heightmap. A game GLB stores measured triangle counts in asset.extras.counts. A terrain ZIP stores them in world.json. All game exports use meters.

GET /api/library accepts q, category, limit and offset. Search ranks up to 100 matches and related references. GET /api/library/:slug returns a full entry with script. GET /api/library/:slug/preview returns the measured model's PNG. Start from an example by creating a project and POSTing that script to its versions endpoint. GET /healthz confirms the process and GET /readyz exercises SQLite and the engine.

## Part 2 handoff

Use the returned title for gallery image alternatives, parameter labels and units for editable controls and actual stats for the viewport. Keep counts in tabular Geist Mono and controls in Geist. Reserve clay for the primary action or selected tool. Pair moss, amber and rust with explicit status text. Announce changed generation stages through a polite live region, keep the editor text available on errors and return focus to the edited part after proposal review. Show a clear empty history until the first save. Do not interpolate user scripts, model errors or prompts as HTML.
