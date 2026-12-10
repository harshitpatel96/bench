"""
Pipeline utilities for processing data through a series of stages.

Each stage transforms input data and passes it to the next stage.
Supports branching pipelines and error handling.
"""

from __future__ import annotations
from dataclasses import dataclass, field
from typing import Callable, Generic, TypeVar, Iterable, Iterator
from collections import deque
import time

T = TypeVar("T")
U = TypeVar("U")


class PipelineError(Exception):
    """Raised when a pipeline stage fails."""
    
    def __init__(self, stage: str, message: str, cause: Exception | None = None):
        """Initialize a pipeline error.
        
        Args:
            stage: Name of the failed stage.
            message: Error message describing the failure.
            cause: Optional underlying exception that caused the failure.
        """
        self.stage = stage
        super().__init__(f"Stage '{stage}' failed: {message}")
        self.__cause__ = cause


@dataclass
class Stage(Generic[T, U]):
    """A single processing stage in a pipeline.
    
    Attributes:
        name: Unique name for this stage.
        transform: Function that transforms input items.
        on_error: Error handling strategy: "fail", "skip", or "default".
        default_value: Value to return when on_error is "default".
    """
    
    name: str
    transform: Callable[[T], U]
    on_error: str = "fail"  # "fail", "skip", "default"
    default_value: U | None = None
    
    def process(self, item: T) -> U:
        """Apply this stage's transformation to an item.
        
        Args:
            item: The input item to process.
            
        Returns:
            The transformed item.
            
        Raises:
            PipelineError: If the transform fails and on_error is "fail".
        """
        try:
            return self.transform(item)
        except Exception as e:
            if self.on_error == "fail":
                raise PipelineError(self.name, str(e), e) from e
            elif self.on_error == "skip":
                raise
            else:
                return self.default_value


class Pipeline(Generic[T]):
    """A sequence of stages that process data."""
    
    def __init__(self, stages: list[Stage] | None = None):
        """Initialize a pipeline.
        
        Args:
            stages: Optional list of stages to include.
        """
        self._stages: list[Stage] = stages or []
        self._branches: dict[str, Pipeline] = {}
    
    def add_stage(self, stage: Stage) -> Pipeline:
        """Add a stage to the end of the pipeline.
        
        Args:
            stage: The stage to add.
            
        Returns:
            Self for method chaining.
        """
        self._stages.append(stage)
        return self
    
    def branch(self, name: str, pipeline: Pipeline) -> Pipeline:
        """Add a named branch to this pipeline.
        
        Branches are alternative processing paths that can be selected
        at runtime.
        
        Args:
            name: Unique name for this branch.
            pipeline: The pipeline to use when this branch is selected.
            
        Returns:
            Self for method chaining.
            
        Raises:
            ValueError: If a branch with this name already exists.
        """
        if name in self._branches:
            raise ValueError(f"Branch '{name}' already exists")
        self._branches[name] = pipeline
        return self
    
    def run(self, items: Iterable[T], branch: str | None = None) -> list:
        """Run all items through the pipeline.
        
        Items that fail processing are skipped. Only successfully processed
        items appear in the result.
        
        Args:
            items: Input items to process.
            branch: Optional branch name to use instead of main pipeline.
            
        Returns:
            List of successfully processed items.
            
        Raises:
            ValueError: If branch name is not found.
        """
        if branch and branch not in self._branches:
            raise ValueError(f"Unknown branch: {branch}")
        
        stages = self._branches[branch]._stages if branch else self._stages
        results = []
        
        for item in items:
            try:
                result = item
                for stage in stages:
                    result = stage.process(result)
                results.append(result)
            except Exception:
                continue
        
        return results
    
    def run_strict(self, items: Iterable[T], branch: str | None = None) -> list:
        """Run items through pipeline, raising on first error.
        
        Unlike run(), this method raises PipelineError immediately
        when any stage fails. No items are skipped.
        
        Args:
            items: Input items to process.
            branch: Optional branch name.
            
        Returns:
            List of all processed items.
            
        Raises:
            PipelineError: If any stage fails.
            ValueError: If branch name is not found.
        """
        if branch and branch not in self._branches:
            raise ValueError(f"Unknown branch: {branch}")
        
        stages = self._branches[branch]._stages if branch else self._stages
        results = []
        
        for item in items:
            result = item
            for stage in stages:
                result = stage.process(result)
            results.append(result)
        
        return results
    
    def __len__(self) -> int:
        """Return the number of stages in this pipeline."""
        return len(self._stages)
    
    def __iter__(self) -> Iterator[Stage]:
        """Iterate over stages in this pipeline."""
        return iter(self._stages)


def batch(items: Iterable[T], size: int) -> Iterator[list[T]]:
    """Group items into fixed-size batches.
    
    Args:
        items: Items to batch.
        size: Maximum batch size. Must be positive.
        
    Yields:
        Lists of items, each with at most `size` elements.
        The final batch may be smaller if items don't divide evenly.
        
    Raises:
        ValueError: If size is not positive.
    """
    if size < 1:
        raise ValueError("Batch size must be positive")
    
    batch: list[T] = []
    for item in items:
        batch.append(item)
        if len(batch) >= size:
            yield batch
            batch = []
    
    if batch:
        yield batch


def throttle(items: Iterable[T], rate: float) -> Iterator[T]:
    """Yield items at a maximum rate per second.
    
    Args:
        items: Items to yield.
        rate: Maximum items per second. Use 0 or negative for no limit.
        
    Yields:
        Items with delays to respect the rate limit.
    """
    if rate <= 0:
        yield from items
        return
    
    interval = 1.0 / rate
    for item in items:
        yield item
        time.sleep(interval)


def retry(
    func: Callable[[], T],
    attempts: int = 3,
    backoff: float = 1.0
) -> T:
    """Call a function with retry and exponential backoff.
    
    The backoff doubles after each failed attempt.
    
    Args:
        func: Function to call.
        attempts: Maximum number of attempts. Must be at least 1.
        backoff: Initial backoff in seconds.
        
    Returns:
        The function's return value on success.
        
    Raises:
        Exception: The last exception if all attempts fail.
        ValueError: If attempts is less than 1.
    """
    if attempts < 1:
        raise ValueError("Attempts must be at least 1")
    
    last_error: Exception | None = None
    delay = backoff
    
    for i in range(attempts):
        try:
            return func()
        except Exception as e:
            last_error = e
            if i < attempts - 1:
                time.sleep(delay)
                delay *= 2
    
    raise last_error


def dedupe(items: Iterable[T], key: Callable[[T], str] | None = None) -> Iterator[T]:
    """Yield unique items, preserving order.
    
    Args:
        items: Items to deduplicate.
        key: Optional function to extract a key for comparison.
            If None, items themselves are compared.
            
    Yields:
        Each item the first time it (or its key) is seen.
        Order is preserved from first occurrence.
    """
    seen: set = set()
    for item in items:
        k = key(item) if key else item
        if k not in seen:
            seen.add(k)
            yield item


class RateLimiter:
    """Token bucket rate limiter."""
    
    def __init__(self, rate: float, capacity: int | None = None):
        """Create a rate limiter.
        
        Args:
            rate: Tokens added per second.
            capacity: Maximum tokens. Defaults to int(rate).
        """
        self.rate = rate
        self.capacity = capacity if capacity is not None else int(rate)
        self._tokens = self.capacity
        self._last = time.monotonic()
    
    def acquire(self, tokens: int = 1) -> float:
        """Wait until tokens are available and consume them.
        
        Args:
            tokens: Number of tokens to consume.
            
        Returns:
            Time waited in seconds.
            
        Raises:
            ValueError: If requesting more tokens than capacity.
        """
        if tokens > self.capacity:
            raise ValueError("Cannot acquire more than capacity")
        
        waited = 0.0
        while self._tokens < tokens:
            needed = tokens - self._tokens
            wait_time = needed / self.rate
            time.sleep(wait_time)
            waited += wait_time
            self._refill()
        
        self._tokens -= tokens
        return waited
    
    def _refill(self) -> None:
        """Refill tokens based on elapsed time."""
        now = time.monotonic()
        elapsed = now - self._last
        self._tokens = min(self.capacity, self._tokens + elapsed * self.rate)
        self._last = now
    
    def try_acquire(self, tokens: int = 1) -> bool:
        """Try to acquire tokens without waiting.
        
        Args:
            tokens: Number of tokens to consume.
            
        Returns:
            True if tokens were acquired, False if insufficient tokens.
        """
        self._refill()
        if self._tokens >= tokens:
            self._tokens -= tokens
            return True
        return False
