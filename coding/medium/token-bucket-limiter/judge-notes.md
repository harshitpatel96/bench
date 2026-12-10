Ground truth: A correct token-bucket implementation must:
1. Track last-check time and current tokens per key
2. On `allow(key)`: refill = (now - last) * rate, tokens = min(burst, tokens + refill), then try to consume 1 token
3. Be thread-safe (Lock per key or global lock with per-key buckets dict)
4. Use the Clock interface from ratelimit/clock.py for testability
5. Raise RateLimitError when denying a request, ValueError for invalid config

Hidden tests cover:
- Burst capacity: exactly `burst` requests succeed, then fail
- Token refill: tokens replenish over time at the specified rate
- Refill caps at burst: waiting doesn't give more than burst tokens
- Per-key isolation: consuming from key A doesn't affect key B
- Invalid config (rate <= 0 or burst <= 0) raises ValueError (prompt specifies this)
- Existing handler behavior unchanged when rate limit not triggered

Rules stated in prompt:
- `setup_rate_limit(rate: float, burst: int) -> None` method on handler
- Handler passes its clock to the RateLimiter
- ValueError for invalid config
- RateLimitError when request denied

Common mistakes: not using clock injection, integer truncation bugs, missing thread safety, wrong error type for config validation.
