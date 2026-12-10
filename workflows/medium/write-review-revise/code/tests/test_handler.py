"""Tests for the request handler."""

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


class TestRequestHandler(unittest.TestCase):
    def test_handle_valid_request(self):
        clock = FakeClock()
        handler = RequestHandler(clock=clock)
        result = handler.handle({"client_ip": "192.168.1.1", "action": "query"})
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["data"]["action"], "query")

    def test_handle_missing_client_ip(self):
        handler = RequestHandler()
        with self.assertRaises(ValueError) as ctx:
            handler.handle({"action": "query"})
        self.assertIn("client_ip", str(ctx.exception))

    def test_handle_missing_action(self):
        handler = RequestHandler()
        with self.assertRaises(ValueError) as ctx:
            handler.handle({"client_ip": "192.168.1.1"})
        self.assertIn("action", str(ctx.exception))

    def test_uses_injected_clock(self):
        clock = FakeClock()
        clock.advance(12345.0)
        handler = RequestHandler(clock=clock)
        result = handler.handle({"client_ip": "192.168.1.1", "action": "query"})
        self.assertEqual(result["data"]["timestamp"], 12345.0)


if __name__ == "__main__":
    unittest.main()
