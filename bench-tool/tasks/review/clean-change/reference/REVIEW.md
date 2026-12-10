Verdict: approve

## Summary

This is a well-implemented feature adding user profile management with avatar upload. The code is clean, properly validated, and thoroughly tested.

## Strengths

1. **Input validation** — Display names are validated for length and allowed characters, avatar files are checked for size and type.

2. **Security** — Avatars are processed through Sharp, which strips any malicious payloads. The file ID is cryptographically random.

3. **Error handling** — The transaction properly rolls back on failure, and the old avatar deletion gracefully handles errors.

4. **Test coverage** — Tests cover the happy path and edge cases (invalid input, oversized files, wrong types).

## Minor observations (not blockers)

- `src/routes/profile.ts:89` — The `deleteOldAvatar` call is fire-and-forget. This is intentional (old avatars get cleaned up eventually), but could be documented with a comment for clarity.

Overall, this is ready to merge. Nice work on the implementation and tests.
