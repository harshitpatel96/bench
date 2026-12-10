## Existing behavior (must be preserved)

Current promotions (in order of application):
- 2-for-50 on books: any 2 books → $50 total (capped at $25 each)
- 10OFF coupon: 10% off subtotal over $100
- Shipping: base rate $5 + $1 per item, free over $50 subtotal

New promotion requirements:
- 3+ books in cart → cheapest book is free (only one book, even with 4+)
- Only books (category === "book") count toward the 3 and are eligible
- Order: remove free book first, then 2-for-50 on remaining books, then coupons
- Example: 3 books at $80, $60, $20 → free $20 → remaining $80, $60 → 2-for-50 caps each at $50 → $100 → 10OFF would make $90

Hidden tests verify:
- New promotion: exactly 3 books → cheapest free
- New promotion: 4+ books → only one free
- New promotion: mixed cart (books + other) → only books count
- Interaction with 2-for-50 (free book removed before 2-for-50)
- Interaction with coupons (coupon applies after promotion)

Edge cases:
- 2 books (no free book)
- 3 books where cheapest is not first
- Books with same price (one free, any is fine)

Rules stated in prompt:
- Promotion applies before coupons and before 2-for-50 deal
- Only one book is free even with 4+ books

Common mistakes: counting free book toward 2-for-50, wrong order of operations, breaking existing promotions.
