# Rubric

## correctness: Pricing correctness (weight 3)
5: All tests pass. Existing pricing behavior unchanged. New promotion correctly handles all edge cases (3+ books, mixed categories, free book excluded from 2-for-50 deal).
3: Most tests pass. Minor issues in edge cases or rounding.
1: Existing tests fail or new promotion is fundamentally broken.

## refactor-quality: Refactor quality (weight 2)
5: Code is clean, readable, well-factored. Nested conditionals eliminated, logic is easy to follow.
3: Some improvement, but still has clarity issues.
1: No refactoring or made it worse.

## test-coverage: Test coverage (weight 1)
5: New tests cover the promotion thoroughly: 3 books, 4+ books, mixed categories, interaction with other promotions.
3: Basic tests only.
1: No new tests.
