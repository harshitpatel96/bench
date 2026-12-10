"""Token-bucket rate limiter implementation."""

import threading
from collections import defaultdict

from .clock import Clock, SystemClock
from .errors import RateLimitError
from .logging_config import get_logger

logger = get_logger(__name__)


class RateLimiter:
    """Token-bucket rate limiter with per-key tracking.

    Each key has its own bucket that refills at the configured rate
    up to the burst capacity.

    Attributes:
        rate: Tokens added per second.
        burst: Maximum tokens per bucket.
    """

    def __init__(self, rate: float, burst: int, clock: Clock | None = None):
        if rate <= 0:
            raise ValueError("rate must be positive")
        if burst <= 0:
            raise ValueError("burst must be positive")

        self.rate = rate
        self.burst = burst
        self._clock = clock or SystemClock()
        self._buckets: dict[str, tuple[float, float]] = defaultdict(
            lambda: (0.0, float(burst))
        )
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        """Try to consume one token for the given key.

        Args:
            key: Unique identifier for the client/resource.

        Returns:
            True if a token was available and consumed, False otherwise.
        """
        now = self._clock.now()

        with self._lock:
            last_check, tokens = self._buckets[key]

            # Refill tokens based on elapsed time
            elapsed = now - last_check
            refill = elapsed * self.rate
            tokens = min(self.burst, tokens + refill)

            if tokens >= 1:
                self._buckets[key] = (now, tokens - 1)
                logger.debug(f"Allowed request for {key}, tokens remaining: {tokens - 1}")
                return True
            else:
                logger.debug(f"Denied request for {key}, tokens: {tokens}")
                return False
