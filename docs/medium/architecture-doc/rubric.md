# Rubric

## accuracy: Documentation accuracy (weight 3)
Measures: Whether the document describes the components, request flow, retries, and dead-letter queue the way the code works.
5: All documented behavior matches code exactly. Components, flow, retry behavior, DLQ all correct.
3: Mostly accurate with 1-2 minor issues.
1: Multiple inaccuracies or described behavior not in code.

## completeness: Coverage of key topics (weight 2)
Measures: Whether the document covers every requested topic: components, request flow, retry and backoff, failures, the dead-letter queue, and how to change it.
5: All requested topics covered: components, request flow, retry/backoff, change guide, failure handling, DLQ.
3: Most topics covered but some gaps.
1: Missing major sections.

## clarity: Clarity and usefulness (weight 1)
Measures: Whether a new engineer could use the document: a clear structure and a diagram that matches the code.
5: Clear, well-organized, useful for a new engineer. Mermaid diagram is accurate and helpful.
3: Decent but could be clearer.
1: Hard to follow or diagram is wrong/misleading.
