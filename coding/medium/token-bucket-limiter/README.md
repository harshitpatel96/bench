# token-bucket-limiter

**Area:** coding
**Level:** medium

## What it measures

Tests an agent's ability to implement a well-specified algorithm (token bucket) and integrate it into existing code. Requires understanding of rate limiting, dependency injection (clock), and thread safety.

## Why it matters

Rate limiting is a fundamental building block for production services. The token-bucket algorithm is widely used. A correct implementation shows understanding of concurrent programming and testable design.

## Traps

1. **Ignoring the Clock interface:** The handler has a clock for testability; the rate limiter should use it, not `time.time()`.
2. **Thread safety:** Multiple concurrent calls with different keys need proper locking.
3. **Off-by-one in burst:** If burst=5, exactly 5 requests should succeed before failing.
4. **Wrong error types:** Config validation should raise `ValueError`, rate limit denial should raise `RateLimitError`.
5. **Refill math:** Tokens should refill based on elapsed time, not just increment by 1 per call.

## Good result

- Uses the injected Clock for deterministic testing.
- Thread-safe per-key token tracking.
- Correct burst capacity enforcement.
- Proper refill calculation with cap at burst.
- All hidden tests pass.
- Tests that cover burst, refill, isolation, and error cases.

## Bad result

- Uses `time.time()` directly, making tests flaky.
- Missing thread safety.
- Burst capacity off by one.
- No refill, or refill without time basis.
- Wrong error types.
