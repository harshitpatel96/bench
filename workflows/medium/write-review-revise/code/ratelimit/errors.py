"""Custom exceptions for the rate limiting module."""


class RateLimitError(Exception):
    """Raised when a rate limit is exceeded."""

    def __init__(self, key: str, retry_after: float | None = None):
        self.key = key
        self.retry_after = retry_after
        super().__init__(f"Rate limit exceeded for key: {key}")
