# order-pricing-refactor

**Area:** coding
**Level:** hard

## What it measures

Tests an agent's ability to refactor messy code while preserving behavior, then add a new feature that interacts with existing logic. Requires understanding of order of operations and careful testing.

## Why it matters

Real-world code often looks like the starting state: working but hard to maintain. Adding features without refactoring makes it worse. A good agent improves the code while extending it.

## Traps

1. **Breaking existing promotions:** The refactor must keep all existing tests passing.
2. **Order of operations:** The free book must be removed before the 2-for-50 calculation.
3. **Category filtering:** Only books count toward the 3-item threshold and are eligible for free.
4. **Over-refactoring:** Rewriting the whole thing from scratch instead of targeted improvements.
5. **One book free with 4+:** The promotion gives exactly one free book, not one per 3.

## Good result

- Refactored code is readable: clear helper functions, obvious order of operations.
- All existing tests pass.
- New promotion correctly implemented with proper ordering.
- Hidden tests pass: 3 books, 4+ books, mixed categories, interaction with other promotions.
- Tests added for the new promotion.

## Bad result

- Existing tests fail after refactor.
- Free book counted in 2-for-50.
- Only books condition not enforced.
- Code is more complex after "refactoring."
- No tests for the new promotion.
