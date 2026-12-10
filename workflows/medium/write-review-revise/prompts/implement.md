Please add a per-key token-bucket rate limiter to this service.

Requirements:
- Add a `RateLimiter` class to `ratelimit/` that implements token-bucket semantics:
  - Constructor takes `rate` (tokens added per second), `burst` (maximum token capacity), and optional `clock: Clock`
  - `allow(key: str) -> bool` returns True if a token was available and consumed
  - Thread-safe for concurrent calls with different keys
- Wire it into `RequestHandler`:
  - Add a `setup_rate_limit(rate: float, burst: int) -> None` method that creates and stores a RateLimiter
  - In `handle()`, check rate limit before processing, raising `RateLimitError` if denied
  - Pass the handler's clock to the RateLimiter
- Raise `ValueError` for invalid configuration (rate <= 0 or burst <= 0)

Follow the existing code style you see in the package: type hints on all public functions, docstrings on classes, the logging style in `ratelimit/logging_config.py`, and unit tests in `tests/`.
