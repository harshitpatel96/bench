Review the changes that were just made. Write a thorough code review to `REVIEW.md`.

Format:
- First line: `Verdict: approve` or `Verdict: request changes`
- Then a blank line
- Then findings (if any), each with:
  - File and line number (e.g., `ratelimit/limiter.py:42`)
  - Severity: critical, high, medium, low
  - What the issue is and why it matters
  - A concrete suggested fix

Focus on correctness, thread safety, and test coverage. Do not change any code. Only write `REVIEW.md`.
