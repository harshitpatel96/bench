"""Tests for pipeline module."""

import unittest
import time
from pipeline import (
    Stage, Pipeline, PipelineError,
    batch, throttle, retry, dedupe,
    RateLimiter
)


class TestStage(unittest.TestCase):
    def test_stage_processes_item(self):
        stage = Stage("upper", str.upper)
        self.assertEqual(stage.process("hello"), "HELLO")
    
    def test_stage_fail_on_error(self):
        def bad(x):
            raise ValueError("oops")
        stage = Stage("bad", bad, on_error="fail")
        with self.assertRaises(PipelineError) as ctx:
            stage.process("test")
        self.assertIn("bad", str(ctx.exception))
    
    def test_stage_skip_on_error(self):
        def bad(x):
            raise ValueError("oops")
        stage = Stage("bad", bad, on_error="skip")
        with self.assertRaises(ValueError):
            stage.process("test")
    
    def test_stage_default_on_error(self):
        def bad(x):
            raise ValueError("oops")
        stage = Stage("bad", bad, on_error="default", default_value="fallback")
        self.assertEqual(stage.process("test"), "fallback")


class TestPipeline(unittest.TestCase):
    def test_empty_pipeline(self):
        pipeline = Pipeline()
        self.assertEqual(len(pipeline), 0)
        self.assertEqual(list(pipeline), [])
    
    def test_add_stage(self):
        pipeline = Pipeline()
        stage = Stage("upper", str.upper)
        pipeline.add_stage(stage)
        self.assertEqual(len(pipeline), 1)
    
    def test_run_basic(self):
        pipeline = Pipeline([
            Stage("upper", str.upper)
        ])
        results = pipeline.run(["hello", "world"])
        self.assertEqual(results, ["HELLO", "WORLD"])
    
    def test_run_with_failure(self):
        def might_fail(x):
            if x == "fail":
                raise ValueError("failed")
            return x.upper()
        
        pipeline = Pipeline([Stage("process", might_fail)])
        results = pipeline.run(["hello", "fail", "world"])
        self.assertEqual(results, ["HELLO", "WORLD"])
    
    def test_run_strict_raises(self):
        def bad(x):
            raise ValueError("always fails")
        
        pipeline = Pipeline([Stage("bad", bad)])
        with self.assertRaises(PipelineError):
            pipeline.run_strict(["test"])
    
    def test_branch(self):
        main = Pipeline([Stage("upper", str.upper)])
        alt = Pipeline([Stage("lower", str.lower)])
        main.branch("lowercase", alt)
        
        results = main.run(["HELLO"], branch="lowercase")
        self.assertEqual(results, ["hello"])
    
    def test_unknown_branch_raises(self):
        pipeline = Pipeline()
        with self.assertRaises(ValueError):
            pipeline.run(["test"], branch="missing")


class TestBatch(unittest.TestCase):
    def test_batch_divisible(self):
        result = list(batch([1, 2, 3, 4, 5, 6], 3))
        self.assertEqual(result, [[1, 2, 3], [4, 5, 6]])
    
    def test_batch_partial_final(self):
        result = list(batch([1, 2, 3, 4, 5], 2))
        self.assertEqual(result, [[1, 2], [3, 4], [5]])
    
    def test_batch_invalid_size(self):
        with self.assertRaises(ValueError):
            list(batch([1, 2, 3], 0))


class TestThrottle(unittest.TestCase):
    def test_throttle_no_limit(self):
        result = list(throttle([1, 2, 3], 0))
        self.assertEqual(result, [1, 2, 3])
    
    def test_throttle_negative_rate(self):
        result = list(throttle([1, 2, 3], -1))
        self.assertEqual(result, [1, 2, 3])
    
    def test_throttle_with_delay(self):
        start = time.time()
        list(throttle([1, 2, 3], 10))
        elapsed = time.time() - start
        # 3 items at 10/sec = about 0.2s of delays
        self.assertGreater(elapsed, 0.15)
        self.assertLess(elapsed, 0.35)


class TestRetry(unittest.TestCase):
    def test_retry_success_first_try(self):
        call_count = 0
        def succeed():
            nonlocal call_count
            call_count += 1
            return "ok"
        
        result = retry(succeed, attempts=3)
        self.assertEqual(result, "ok")
        self.assertEqual(call_count, 1)
    
    def test_retry_success_after_failure(self):
        call_count = 0
        def eventually_succeed():
            nonlocal call_count
            call_count += 1
            if call_count < 2:
                raise ValueError("not yet")
            return "ok"
        
        result = retry(eventually_succeed, attempts=3, backoff=0.01)
        self.assertEqual(result, "ok")
        self.assertEqual(call_count, 2)
    
    def test_retry_all_fail(self):
        def always_fail():
            raise ValueError("always")
        
        with self.assertRaises(ValueError):
            retry(always_fail, attempts=2, backoff=0.01)
    
    def test_retry_invalid_attempts(self):
        with self.assertRaises(ValueError):
            retry(lambda: 1, attempts=0)


class TestDedupe(unittest.TestCase):
    def test_dedupe_basic(self):
        result = list(dedupe([1, 2, 1, 3, 2]))
        self.assertEqual(result, [1, 2, 3])
    
    def test_dedupe_with_key(self):
        items = ["a", "A", "b", "B"]
        result = list(dedupe(items, key=str.lower))
        self.assertEqual(result, ["a", "b"])
    
    def test_dedupe_preserves_order(self):
        result = list(dedupe([3, 2, 1, 2, 3]))
        self.assertEqual(result, [3, 2, 1])


class TestRateLimiter(unittest.TestCase):
    def test_acquire_below_capacity(self):
        limiter = RateLimiter(rate=10, capacity=5)
        limiter.acquire(3)
        self.assertEqual(limiter._tokens, 2)
    
    def test_acquire_too_many_raises(self):
        limiter = RateLimiter(rate=10, capacity=5)
        with self.assertRaises(ValueError):
            limiter.acquire(10)
    
    def test_try_acquire_success(self):
        limiter = RateLimiter(rate=10, capacity=5)
        self.assertTrue(limiter.try_acquire(3))
        self.assertEqual(limiter._tokens, 2)
    
    def test_try_acquire_insufficient(self):
        limiter = RateLimiter(rate=10, capacity=5)
        limiter.acquire(5)
        self.assertFalse(limiter.try_acquire(1))
    
    def test_capacity_defaults_to_rate(self):
        limiter = RateLimiter(rate=10)
        self.assertEqual(limiter.capacity, 10)


if __name__ == "__main__":
    unittest.main()
