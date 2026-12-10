Please refactor `pricing/calculate.ts` for readability, then add a new promotion: "buy 3 books, the cheapest is free".

The current code works (tests pass) but is hard to follow - nested conditionals, duplicated discount logic, magic numbers scattered throughout. A teammate who's never seen this code should be able to understand it quickly.

For the new promotion:
- When a cart has 3+ books, the cheapest book is free
- Only applies to items with `category === "book"`
- Only one book is free even if there are 4+ books

Keep the existing tests passing. Add tests for the new promotion.

Don't over-engineer - aim for clean, straightforward code that someone could pick up in a year.
