"""Hidden tests for rate limiter implementation."""

import unittest

from ratelimit.clock import Clock
from ratelimit.errors import RateLimitError
from ratelimit.handler import RequestHandler


class FakeClock(Clock):
    """Test double for deterministic time."""

    def __init__(self):
        self._time = 0.0

    def now(self) -> float:
        return self._time

    def advance(self, seconds: float) -> None:
        self._time += seconds


class TestTokenBucketBurst(unittest.TestCase):
    """Test burst capacity enforcement."""

    def test_burst_capacity(self):
        """Burst requests should succeed, then fail."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=10, burst=5)

        # Burst of 5 should succeed
        for _ in range(5):
            result = handler.handle({"client_ip": "192.168.1.1", "action": "query"})
            self.assertEqual(result["status"], "ok")

        # 6th request should fail
        with self.assertRaises(RateLimitError):
            handler.handle({"client_ip": "192.168.1.1", "action": "query"})

    def test_burst_capacity_different_keys(self):
        """Each key has its own burst capacity."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=10, burst=3)

        # Exhaust key A
        for _ in range(3):
            handler.handle({"client_ip": "10.0.0.1", "action": "query"})

        # Key B should still have capacity
        result = handler.handle({"client_ip": "10.0.0.2", "action": "query"})
        self.assertEqual(result["status"], "ok")


class TestTokenBucketRefill(unittest.TestCase):
    """Test token refill over time."""

    def test_fractional_refill(self):
        """Tokens refill proportionally to elapsed time."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=10, burst=10)

        # Consume all tokens
        for _ in range(10):
            handler.handle({"client_ip": "192.168.1.1", "action": "query"})

        with self.assertRaises(RateLimitError):
            handler.handle({"client_ip": "192.168.1.1", "action": "query"})

        # Advance 0.5 seconds at rate=10, should get 5 tokens back
        clock.advance(0.5)

        # 5 requests should succeed
        for _ in range(5):
            result = handler.handle({"client_ip": "192.168.1.1", "action": "query"})
            self.assertEqual(result["status"], "ok")

        # 6th should fail
        with self.assertRaises(RateLimitError):
            handler.handle({"client_ip": "192.168.1.1", "action": "query"})

    def test_refill_caps_at_burst(self):
        """Tokens don't exceed burst capacity."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=10, burst=5)

        # Wait 10 seconds (would refill 100 tokens if uncapped)
        clock.advance(10.0)

        # Should only have 5 tokens (burst capacity)
        for _ in range(5):
            handler.handle({"client_ip": "192.168.1.1", "action": "query"})

        with self.assertRaises(RateLimitError):
            handler.handle({"client_ip": "192.168.1.1", "action": "query"})


class TestPerKeyIsolation(unittest.TestCase):
    """Test that keys are isolated from each other."""

    def test_per_key_isolation(self):
        """Consuming from one key doesn't affect another."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=1, burst=2)

        # Exhaust key A
        handler.handle({"client_ip": "10.0.0.1", "action": "query"})
        handler.handle({"client_ip": "10.0.0.1", "action": "query"})

        with self.assertRaises(RateLimitError):
            handler.handle({"client_ip": "10.0.0.1", "action": "query"})

        # Key B should be unaffected
        result = handler.handle({"client_ip": "10.0.0.2", "action": "query"})
        self.assertEqual(result["status"], "ok")

    def test_different_clients_independent(self):
        """Multiple clients can operate independently."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=5, burst=5)

        clients = ["10.0.0.1", "10.0.0.2", "10.0.0.3"]

        # Each client should be able to burst
        for client in clients:
            for _ in range(5):
                result = handler.handle({"client_ip": client, "action": "query"})
                self.assertEqual(result["status"], "ok")

            # Each should be rate limited
            with self.assertRaises(RateLimitError):
                handler.handle({"client_ip": client, "action": "query"})


class TestInvalidConfig(unittest.TestCase):
    """Test error handling for invalid configuration."""

    def test_invalid_rate_raises_value_error(self):
        """Rate <= 0 should raise ValueError."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        with self.assertRaises(ValueError):
            handler.setup_rate_limit(rate=0, burst=10)

    def test_negative_rate_raises_value_error(self):
        """Negative rate should raise ValueError."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        with self.assertRaises(ValueError):
            handler.setup_rate_limit(rate=-5, burst=10)

    def test_invalid_burst_raises_value_error(self):
        """Burst <= 0 should raise ValueError."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        with self.assertRaises(ValueError):
            handler.setup_rate_limit(rate=10, burst=0)


class TestExistingBehavior(unittest.TestCase):
    """Test that existing handler behavior is preserved."""

    def test_valid_request_still_works(self):
        """Valid requests should still be processed."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=10, burst=20)

        result = handler.handle({"client_ip": "192.168.1.1", "action": "query"})
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["data"]["action"], "query")

    def test_invalid_request_still_raises_value_error(self):
        """Malformed requests should still raise ValueError, not RateLimitError."""
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        handler.setup_rate_limit(rate=10, burst=20)

        with self.assertRaises(ValueError):
            handler.handle({"action": "query"})

        with self.assertRaises(ValueError):
            handler.handle({"client_ip": "192.168.1.1"})


if __name__ == "__main__":
    unittest.main()
