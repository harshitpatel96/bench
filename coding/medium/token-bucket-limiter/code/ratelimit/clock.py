"""Clock abstraction for testable time-dependent code."""

import time
from abc import ABC, abstractmethod


class Clock(ABC):
    """Abstract clock interface for dependency injection."""

    @abstractmethod
    def now(self) -> float:
        """Return current time as seconds since epoch."""
        ...


class SystemClock(Clock):
    """Real system clock."""

    def now(self) -> float:
        return time.time()
