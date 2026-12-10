"""Request handler for the rate limiting service."""

from .clock import Clock, SystemClock
from .errors import RateLimitError
from .limiter import RateLimiter
from .logging_config import get_logger

logger = get_logger(__name__)


class RequestHandler:
    """Handles incoming requests with rate limiting.

    This is a simple request processor with per-key rate limiting
    using token-bucket semantics.
    """

    def __init__(self, clock: Clock | None = None):
        self._clock = clock or SystemClock()
        self._limiter: RateLimiter | None = None

    def setup_rate_limit(self, rate: float, burst: int) -> None:
        """Configure rate limiting for this handler.

        Args:
            rate: Tokens added per second per key.
            burst: Maximum tokens per key.

        Raises:
            RateLimitError: If rate or burst is invalid.
        """
        self._limiter = RateLimiter(rate=rate, burst=burst, clock=self._clock)

    def handle(self, request: dict) -> dict:
        """Process a request.

        Args:
            request: Dict with 'client_ip' and 'action' keys.

        Returns:
            Dict with 'status' and optional 'data'.

        Raises:
            RateLimitError: If rate limit is exceeded.
            ValueError: If request is malformed.
        """
        client_ip = request.get("client_ip")
        if not client_ip:
            raise ValueError("missing client_ip")

        action = request.get("action")
        if not action:
            raise ValueError("missing action")

        # Check rate limit if configured
        if self._limiter and not self._limiter.allow(client_ip):
            logger.warning(f"Rate limit exceeded for {client_ip}")
            raise RateLimitError(client_ip)

        # Process the request (simulated)
        logger.info(f"Processing action '{action}' for {client_ip}")

        return {
            "status": "ok",
            "data": {"action": action, "timestamp": self._clock.now()},
        }
