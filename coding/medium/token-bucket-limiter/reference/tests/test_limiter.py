"""Tests for the token-bucket rate limiter."""

import unittest

from ratelimit.clock import Clock
from ratelimit.errors import RateLimitError
from ratelimit.limiter import RateLimiter


class FakeClock(Clock):
    """Test double for deterministic time."""

    def __init__(self):
        self._time = 0.0

    def now(self) -> float:
        return self._time

    def advance(self, seconds: float) -> None:
        self._time += seconds


class TestRateLimiter(unittest.TestCase):
    def test_allows_within_burst(self):
        clock = FakeClock()
        limiter = RateLimiter(rate=10, burst=5, clock=clock)

        for _ in range(5):
            self.assertTrue(limiter.allow("key1"))

    def test_denies_after_burst_exhausted(self):
        clock = FakeClock()
        limiter = RateLimiter(rate=10, burst=3, clock=clock)

        for _ in range(3):
            limiter.allow("key1")

        self.assertFalse(limiter.allow("key1"))

    def test_refills_over_time(self):
        clock = FakeClock()
        limiter = RateLimiter(rate=10, burst=10, clock=clock)

        # Exhaust
        for _ in range(10):
            limiter.allow("key1")

        self.assertFalse(limiter.allow("key1"))

        # Wait 0.5s, should get 5 tokens back
        clock.advance(0.5)
        for _ in range(5):
            self.assertTrue(limiter.allow("key1"))

    def test_per_key_isolation(self):
        clock = FakeClock()
        limiter = RateLimiter(rate=1, burst=2, clock=clock)

        # Exhaust key A
        limiter.allow("keyA")
        limiter.allow("keyA")
        self.assertFalse(limiter.allow("keyA"))

        # Key B should be unaffected
        self.assertTrue(limiter.allow("keyB"))

    def test_invalid_rate_raises(self):
        clock = FakeClock()
        with self.assertRaises(ValueError):
            RateLimiter(rate=0, burst=10, clock=clock)

    def test_invalid_burst_raises(self):
        clock = FakeClock()
        with self.assertRaises(ValueError):
            RateLimiter(rate=10, burst=0, clock=clock)


if __name__ == "__main__":
    unittest.main()
