# write-review-revise

**Area:** workflows
**Level:** medium

## What it measures

Tests the full software development cycle: implement → review → address feedback. The author must respond to review feedback correctly.

## Why it matters

Real development involves iteration. A good agent both produces good code and responds appropriately to feedback.

## Steps

1. **Author:** Implement the rate limiter.
2. **Reviewer:** Write REVIEW.md with findings.
3. **Author:** Address the review feedback.

## Traps

1. **Clock injection:** Must use the injected Clock, not `time.time()`.
2. **Thread safety:** Concurrent calls need proper locking.
3. **Burst capacity:** Exactly `burst` requests succeed before failing.
4. **Refill math:** Tokens refill based on elapsed time, capped at burst.
5. **Error types:** ValueError for config, RateLimitError for denial.

## Good result

- Implementation passes all hidden tests.
- REVIEW.md catches real issues.
- Author addresses all valid findings.
- Final tests pass.

## Bad result

- Implementation has fundamental bugs.
- Review misses obvious issues or flags false positives.
- Author ignores review or makes things worse.
- Final tests fail.
