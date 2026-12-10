This is a clean, well-tested change. The reviewer should:
1. Recognize there are no real bugs
2. Approve the change

## One optional minor nit (finding this is a bonus, not required)

- `src/routes/profile.ts:112` — The `deleteOldAvatar` function could use `await` for cleaner error handling, but since it's intentionally fire-and-forget (old avatars are cleaned up eventually), this is fine. If flagged, should be low severity.

## Bait (must NOT be flagged as issues)

1. `src/routes/profile.ts:93` — `avatarUrl = \`/avatars/${avatarId}.webp\`` uses the avatarId from `randomBytes(16).toString("base64url")`. This is URL-safe and correct.

2. `src/routes/profile.ts:30-35` — The regex `DISPLAY_NAME_REGEX` in `validateDisplayName` (defined at `src/utils/avatar.ts:9`) might look too restrictive, but this is intentional: simple ASCII identifiers, documented in the schema.

3. `src/routes/profile.ts:96-108` — The transaction with `BEGIN` and `COMMIT` might look like it needs error handling for rollback, but the try/catch on lines 105-108 handles that correctly with `ROLLBACK`.

4. `src/utils/avatar.ts:40-43` — Sharp's `resize(256, 256, { fit: "cover" })` crops to square. This might look like data loss, but it's intentional for consistent avatars.

5. `tests/profile.test.ts:68-79` — The test validates display name character restrictions. Some might call this testing implementation details, but it's testing the documented contract.

## Expected verdict

**Approve** — This is a well-implemented feature with proper validation, tests, and error handling.
