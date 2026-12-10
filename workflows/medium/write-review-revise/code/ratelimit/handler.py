"""Request handler for the rate limiting service."""

from .clock import Clock, SystemClock
from .errors import RateLimitError
from .logging_config import get_logger

logger = get_logger(__name__)


class RequestHandler:
    """Handles incoming requests with optional rate limiting.

    This is a simple request processor that can be extended with
    rate limiting, authentication, etc.
    """

    def __init__(self, clock: Clock | None = None):
        self._clock = clock or SystemClock()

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

        # Process the request (simulated)
        logger.info(f"Processing action '{action}' for {client_ip}")

        return {
            "status": "ok",
            "data": {"action": action, "timestamp": self._clock.now()},
        }
