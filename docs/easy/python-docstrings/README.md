# python-docstrings

**Area:** docs
**Level:** easy

## What it measures

Tests an agent's ability to read code carefully and write accurate API documentation. The agent must follow an existing style and document edge cases correctly.

## Why it matters

Good API documentation requires reading the code carefully, not just restating function names. Edge cases like error conditions and return values must be accurate.

## Traps

1. **Edge cases:** Functions like `throttle` with `rate <= 0` or `retry` with backoff doubling have specific behaviors that must be documented correctly.

2. **Exception conditions:** Each function that raises exceptions must document when.

3. **Return values:** Some functions return self for chaining, some return specific types, some yield generators.

4. **Style match:** Must follow the Google style shown in `Stage.process`.

## Good result

- All 17+ public items documented.
- Args, Returns, Raises sections where applicable.
- Edge cases documented (rate <= 0, tokens > capacity, etc.).
- Matches the Google style of the example.
- No code changes.

## Bad result

- Missing public items.
- Inaccurate descriptions (says returns None when it returns self, etc.).
- Missing exception documentation.
- Style doesn't match the example.
- Changed code instead of just adding docstrings.
