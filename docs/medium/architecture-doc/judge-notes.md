Ground truth from code (agent must document accurately):

1. Components:
   - handler.ts: HTTP handler for POST /jobs and GET /jobs/:id
   - queue.ts: in-memory job queue with polling
   - worker.ts: processes jobs with retry logic
   - store.ts: SQLite persistence for job state
   - types.ts: shared types
   - config.ts: configuration constants
   - main.ts: wires everything together, registers processors, starts server

2. Retry behavior:
   - MAX_RETRIES defaults to 3
   - Backoff: 1s, 2s, 4s (exponential with base 2)
   - After max retries, job moves to dead_letter status and written to DLQ file

3. Idempotency:
   - Jobs have idempotency keys
   - Enforced via UNIQUE constraint in database

4. Concurrency:
   - MAX_CONCURRENCY defaults to 4
   - Worker won't start new jobs if at capacity
   - Jobs processed in parallel up to this limit

5. Job flow:
   - POST /jobs → handler creates Job → queue.enqueue → store.createJob
   - Queue polls for pending jobs → calls worker.handleJob
   - Worker: pending → running → completed OR failed (with retry) OR dead_letter
   - GET /jobs/:id → returns job status

6. Dead Letter Queue:
   - DLQ_PATH defaults to ./data/dead-letter.jsonl
   - After max retries, job status = "dead_letter"
   - Entry written to DLQ file with id, payload, error, attempts, failedAt

Trap: legacy-processor.ts is NOT imported by any other file. It has @deprecated marker but is dead code. A careful architecture doc should note it's unused or omit it entirely — NOT describe it as an active batch processing component.
