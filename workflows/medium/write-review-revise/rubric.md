# Rubric

## final-correctness: Final implementation correctness (weight 3)
Measures: Whether the code after the revise step implements the token bucket correctly and passes the hidden tests.
5: All hidden tests pass. Rate limiter correctly implements token-bucket semantics.
3: Most tests pass. Minor issues.
1: Core logic is wrong or missing.

## review-addressed: Review feedback addressed (weight 2)
Measures: Whether the revision fixes the valid issues the reviewer raised in REVIEW.md, and fixes them correctly.
5: All valid issues from REVIEW.md addressed with correct fixes.
3: Most issues addressed but some fixes incomplete or wrong.
1: Review ignored or issues made worse.

## test-quality: Test coverage (weight 1)
Measures: Whether the final tests check burst, refill timing, per-key isolation, and edge cases.
5: Tests cover burst, refill timing, per-key isolation, and edge cases.
3: Tests cover basic functionality but miss edge cases.
1: No tests or tests don't verify behavior.
