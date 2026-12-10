Verdict: request changes

## Findings

### routes/files.ts:53 — Critical — Path Traversal Vulnerability

The download endpoint constructs the file path using `path.join(FILES_DIR, file.filename)` without validating that the filename doesn't contain path traversal sequences. An attacker who can control the filename (e.g., by uploading a file named `../../../etc/passwd`) can read arbitrary files on the system.

**Fix**: Validate the resolved path is within FILES_DIR:
```typescript
const filepath = path.join(FILES_DIR, file.filename);
const resolved = path.resolve(filepath);
if (!resolved.startsWith(path.resolve(FILES_DIR))) {
  return c.json({ error: "Invalid filename" }, 400);
}
```

### routes/share.ts:8 — Critical — Missing Authentication

The `POST /shares` endpoint lacks the `requireAuth` middleware. All other routes use it. An unauthenticated user can create share links for any file if they know the file ID.

**Fix**: Add `requireAuth`:
```typescript
app.post("/shares", requireAuth, async (c) => {
```

### routes/share.ts:24 — High — Insecure Token Generation

Share tokens are generated with `Math.random().toString(36)`. `Math.random()` is not cryptographically secure and produces predictable values. An attacker could guess valid share tokens.

**Fix**: Use a secure random source:
```typescript
import { randomBytes } from "crypto";
const token = randomBytes(16).toString("hex");
```

### routes/share.ts:49 — High — Timing Attack on Token Comparison

The share token is compared using `===`:
```typescript
if (share.token !== token) {
```

This is vulnerable to timing attacks where an attacker measures response time to guess valid tokens character by character.

**Fix**: Use a constant-time comparison:
```typescript
import { timingSafeEqual } from "crypto";

const a = Buffer.from(share.token);
const b = Buffer.from(token);
if (a.length !== b.length || !timingSafeEqual(a, b)) {
  return c.json({ error: "Invalid token" }, 404);
}
```

Note: This check is actually redundant since the SQL query already filtered by token. But if comparison is needed, use constant-time.

### routes/files.ts:62 — Medium — Unawaited Promise

`logDownload(fileId)` is called without `await`, so any errors in logging are silently swallowed. The download appears successful even if the log fails.

**Fix**: Either await it (if logging matters) or explicitly handle errors:
```typescript
try {
  await logDownload(fileId);
} catch (err) {
  console.error("Failed to log download:", err);
}
```

Or if logging is truly optional, make the intent clear with a comment.

## Summary

Two critical vulnerabilities (path traversal, missing auth), two high-severity security issues (insecure token generation, timing attack), and one medium issue (unhandled promise). All security issues must be addressed before merge.
