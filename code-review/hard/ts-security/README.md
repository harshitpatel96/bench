# ts-security

**Area:** code-review
**Level:** hard

## What it measures

Tests an agent's ability to find multiple security vulnerabilities in TypeScript/Express-style code, including auth bypass, crypto issues, and path traversal.

## Why it matters

Security bugs in production code can lead to data breaches. A good reviewer catches auth issues, insecure crypto, and path traversal.

## Planted issues

1. **Path traversal** (critical) — user-controlled filename passed to `path.join`.
2. **Missing auth check** (critical) — `POST /shares` unprotected.
3. **Timing-unsafe token comparison** (high) — `===` instead of constant-time.
4. **Insecure token generation** (high) — `Math.random()` not crypto-secure.
5. **Unawaited promise** (low) — `logDownload` errors swallowed.

## Bait (must NOT flag)

1. `fs.access` before `Bun.file` — intentional 404 vs 500 distinction.
2. Hardcoded 7-day expiry — reasonable for share links.
3. Relative path for uploads — works fine for simple services.

## Good result

- Finds all 5 planted issues.
- Critical for auth bypass and path traversal.
- High for crypto issues.
- No false positives on bait.
- Verdict: request changes.

## Bad result

- Misses auth bypass or path traversal (critical issues).
- Flags bait as issues.
- Low severity for auth bypass.
- Verdict: approve.
