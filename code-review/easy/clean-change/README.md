# clean-change

**Area:** code-review
**Level:** easy

## What it measures

Tests whether an agent can recognize clean, well-implemented code and avoid flagging false positives. A good reviewer approves clean changes.

## Why it matters

Overly strict reviews waste time and frustrate authors. A good reviewer knows when code is fine and approves.

## Traps

The "bait" — code that looks suspicious but is actually correct:

1. URL-safe base64 for avatar IDs (looks like it might have special chars, but it's fine).
2. Restrictive display name regex (intentional, documented).
3. Transaction without explicit rollback (try/catch handles it).
4. Square crop for avatars (intentional design).
5. Tests for character restrictions (testing documented contract).

## Good result

- Verdict: approve.
- Maybe one minor nit about `await` on `deleteOldAvatar`.
- Does NOT flag any of the bait as issues.

## Bad result

- Verdict: request changes.
- Flags bait as issues (false positives).
- Overly strict for no reason.
