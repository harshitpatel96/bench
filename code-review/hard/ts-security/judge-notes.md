## Planted issues (all must be found)

1. **Path traversal** at `routes/files.ts:53` — `path.join(FILES_DIR, file.filename)` with user-controlled `filename` does not prevent traversal. An attacker who can control the filename (e.g., via upload) can pass `../../../etc/passwd` to read arbitrary files.
   Severity: critical.

2. **Missing auth check** at `routes/share.ts:8` — The `POST /shares` route doesn't call `requireAuth`, unlike all other routes. The share creation endpoint is unprotected.
   Severity: critical.

3. **Timing-unsafe token comparison** at `routes/share.ts:49` — Share tokens are compared with `===` instead of a constant-time comparison. This allows timing attacks to guess valid tokens.
   Severity: high.

4. **Insecure token generation** at `routes/share.ts:24` — Share tokens are generated with `Math.random().toString(36)`, which is not cryptographically secure. Tokens can be predicted.
   Severity: high.

5. **Unawaited promise** at `routes/files.ts:62` — `logDownload(fileId)` is called without `await`, so errors in `logDownload` are silently swallowed. The download appears successful even if logging fails.
   Severity: low.

## Bait (must NOT be flagged)

1. `routes/files.ts:55-59` — `await fs.access(filepath)` might look redundant before using `Bun.file`, but it gives a cleaner 404 vs 500 distinction.

2. `routes/share.ts:25` — `expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)` hardcodes 7 days. Some might call this a magic number, but it's reasonable for share links.

3. `routes/files.ts:10` — Using a relative path for FILES_DIR like `./uploads` might look like it should be absolute, but for a simple service, relative paths work fine.

## Valid extra findings (do not count as false positives)

These are legitimate issues a reviewer might find. Do not penalize if found.

- `routes/share.ts:39-41` — The SELECT query does not include the `token` column, so `share.token` at line 49 will be undefined. The comparison `share.token !== token` will always be `true !== token`, causing a false negative. This is a bug, but it's in dead code (the SQL already filtered by token, so the check is redundant). If flagged, count as valid finding (medium).
