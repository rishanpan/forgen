# Reference library

Each entries file is an editable JSON record. The id matches the filename and uses lowercase words joined with hyphens. Author id, title, prompt, category, tags, notes and script. Verification writes units, parameters, stats and preview. The index is a reproducible snapshot for the API. The SQLite FTS5 table is rebuilt from that snapshot at startup.

The 62 original examples use Sculta-Pipe and the modeling idioms documented by wrong-nebula and Sculta contributors. The engine and its examples informed the use of turned profiles, through cutters, grouped materials, repeated details and bevels. Sculta's MIT notice is in the repository NOTICE.

Run `pnpm verify` from the workspace root. It evaluates every script in a reset, strict Sculta session, rejects empty or open geometry, measures the named solids and renders 640px isometric previews. Inspect the preview changes and run the tests before releasing. Adding a source needs no database migration.

## Retrieval

Library.retrieve takes a query, optional category and count. Explicit categories constrain results. Without a filter the keyword classifier boosts matching categories. SQLite ranks terms across title, prompt, tags, category and notes. Related entries fill out the few-shot set when a query has few exact matches. Terms are tokenized and quoted before binding to MATCH.

## Promotion

Only an operator with access to the local database and source tree can promote a candidate. There is no public write route. Successful generations store their original prompt, script, stats, owner and version in candidates. Use a consistent, access-controlled SQLite backup on a build machine. Review the exact prompt and script for personal information, usage rights and approval to publish before proceeding. Never commit that database.

1. List candidate identifiers and version IDs with `SELECT id, versionId FROM candidates` in the authorized database.
2. Set DATABASE_PATH to the local backup. Create an editorial JSON file with a new id, title, category, tags array and technique notes using the existing entries as guidance.
3. Run `pnpm promote "$CANDIDATE_ID" "$EDITORIAL_JSON"`. The command reads the prompt and script from the selected row, checks them, refuses to overwrite a source, and verifies the whole collection.
4. Review the new PNG and metadata. Commit the source, preview and refreshed index together, rebuild and deploy. To withdraw an entry, remove its source and preview and regenerate the index. Keep the minimum seed coverage intact.
