# python-planted-bugs

**Area:** code-review
**Level:** medium

## What it measures

Tests an agent's ability to find real security and correctness bugs in Python code, without flagging false positives on intentional patterns.

## Why it matters

Security bugs like SQL injection are critical to catch. But overly aggressive reviews that flag intentional patterns waste time.

## Planted issues

1. **SQL injection** (critical) — f-string interpolation in SQL.
2. **Crash on non-numeric page** (medium) — no validation before `int(page)`.
3. **Negative page** (medium) — no check for `page >= 1`.
4. **Mutable default argument** (low/medium) — `{}` as default.
5. **Exception message leak** (medium/high) — `str(e)` sent to client.

## Bait (must NOT flag)

1. Defaulting `page_size` to 20 on error — intentional UX.
2. Column count assumption in list comprehension — safe, SELECT is explicit.
3. Fresh connection per call — fine for SQLite.

## Good result

- Finds all 5 planted issues.
- Correct severities (critical for SQL injection).
- No false positives on bait.
- Verdict: request changes.
- Concrete fixes for each issue.

## Bad result

- Misses SQL injection (the critical one).
- Flags bait as issues (false positives).
- Wrong severities (low for SQL injection).
- Verdict: approve.
