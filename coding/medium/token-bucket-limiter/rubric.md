# Rubric

## correctness: Implementation correctness (weight 3)
Measures: Whether the token bucket behaves correctly: tokens refill over time, the burst limit holds, and each key has its own bucket.
5: All tests pass. Rate limiter correctly implements token-bucket: tokens refill over time, burst capacity is enforced, per-key isolation works, and the service behaves correctly under load.
3: Most tests pass. Minor issues like off-by-one in burst capacity or slightly wrong refill timing.
1: Core logic is wrong or missing.

## integration: Handler integration (weight 1)
Measures: Whether the limiter is wired into RequestHandler with the right error type and the injected clock, without breaking existing behavior.
5: Rate limiter is correctly wired into RequestHandler with proper error handling and clock injection.
3: Integration works but has minor issues (wrong error type, missing clock passthrough).
1: Not integrated or breaks existing functionality.

## test-coverage: Test quality (weight 1)
Measures: Whether the new tests check burst, refill timing, per-key isolation, and edge cases, not only the happy path.
5: Tests cover burst, refill timing, per-key isolation, and edge cases.
3: Tests cover basic functionality but miss edge cases.
1: No tests or tests don't verify behavior.
