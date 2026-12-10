Ground truth for each public item (agent must document accurately):

1. Stage.__init__: name and optional processor callable. processor defaults to None.

2. Stage.process: The example docstring. Must match its style.

3. Stage.__repr__: Returns "Stage(name=...)" format.

4. Pipeline.__init__: Optional stages list, initializes empty _stages and _branches dict.

5. Pipeline.add_stage: Returns self for chaining.

6. Pipeline.branch: Raises ValueError if branch name already exists.

7. Pipeline.run: Returns list of successfully processed items. Skips items that fail. Raises ValueError for unknown branch.

8. Pipeline.run_strict: Raises PipelineError on any failure. Does NOT skip failed items.

9. Pipeline.__len__: Returns number of stages.

10. Pipeline.__iter__: Iterates over stages.

11. batch: Yields lists of items. Size must be positive (raises ValueError). Yields partial final batch if items don't divide evenly.

12. throttle: Rate <= 0 means no limit (yields immediately). Uses time.sleep between yields.

13. retry: Attempts must be >= 1 (raises ValueError). Doubles backoff after each failure. Raises the last exception if all attempts fail.

14. dedupe: Preserves order. Optional key function. Yields first occurrence only.

15. RateLimiter.__init__: Capacity defaults to int(rate).

16. RateLimiter.acquire: Returns wait time in seconds. Raises ValueError if tokens > capacity.

17. RateLimiter.try_acquire: Returns bool, no waiting. True if acquired, False if insufficient tokens.
