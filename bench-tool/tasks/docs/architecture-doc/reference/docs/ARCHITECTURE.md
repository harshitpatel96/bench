# Job Processing Service Architecture

This document describes the architecture of the job processing service for engineers joining the project.

## Overview

The service processes asynchronous jobs via HTTP API. Jobs are created via POST request, queued for processing, and executed by workers with automatic retry and backoff. Failed jobs eventually land in a dead letter queue for investigation.

## Components

| Component | File | Purpose |
|-----------|------|---------|
| Config | `src/config.ts` | Loads configuration from environment variables |
| Store | `src/store.ts` | SQLite persistence for job state |
| Queue | `src/queue.ts` | Polls for pending jobs and dispatches to workers |
| Worker | `src/worker.ts` | Executes jobs with retry and backoff logic |
| Handler | `src/handler.ts` | HTTP endpoints for job creation and status |
| Main | `src/main.ts` | Wires components together and starts the server |

### Config

Loads settings from environment variables with sensible defaults:

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3000 | HTTP server port |
| `MAX_CONCURRENCY` | 4 | Maximum concurrent job executions |
| `POLL_INTERVAL_MS` | 1000 | Queue poll interval in milliseconds |
| `MAX_RETRIES` | 5 | Maximum retry attempts per job |
| `BACKOFF_MS` | 1000 | Initial retry backoff in milliseconds |
| `MAX_BACKOFF_MS` | 60000 | Maximum backoff cap (60 seconds) |
| `DB_PATH` | `./data/jobs.db` | SQLite database path |
| `DLQ_PATH` | `./data/dead-letter.jsonl` | Dead letter queue file |

### Store

SQLite-based persistence using Bun's built-in sqlite module. The `jobs` table tracks:

- Job ID (UUID)
- Status (pending, running, completed, failed, dead_letter)
- Payload (JSON)
- Result (JSON, on success)
- Error message (on failure)
- Attempt count
- Timestamps (created, updated)
- Idempotency key (optional, unique)

Indexes on `status` and `idempotency_key` support efficient queries.

### Queue

Polls the store for pending jobs at the configured interval. When a pending job is found, it invokes the worker's callback. The queue does not execute jobs itself—it coordinates between the handler and worker.

### Worker

Executes jobs with these behaviors:

- **Concurrency**: Never exceeds `MAX_CONCURRENCY` parallel executions
- **Processors**: Registered by job type (e.g., "echo", "sleep")
- **Retry**: On failure, increments attempt count and schedules retry
- **Backoff**: Exponential backoff starting at `BACKOFF_MS`, doubling each retry, capped at `MAX_BACKOFF_MS`
- **Dead Letter**: After `MAX_RETRIES` failures, job moves to `dead_letter` status and is written to the DLQ file

### Handler

Three HTTP endpoints:

- `POST /jobs` — Create a new job. Returns job ID and status. Supports idempotency via optional `idempotencyKey`.
- `GET /jobs/:id` — Get job status and details.
- `GET /stats` — Get queue statistics (pending, running, failed counts).

## Request Flow

```mermaid
sequenceDiagram
    participant Client
    participant Handler
    participant Queue
    participant Store
    participant Worker

    Client->>Handler: POST /jobs {payload}
    Handler->>Store: createJob(job)
    Handler-->>Client: 201 {jobId, status}
    
    loop Poll interval
        Queue->>Store: findByStatus("pending")
        Store-->>Queue: [pending jobs]
        Queue->>Worker: onJobReady(job)
    end
    
    Worker->>Store: updateJob(status="running")
    Worker->>Worker: execute processor
    
    alt Success
        Worker->>Store: updateJob(status="completed", result)
    else Failure (attempts < MAX_RETRIES)
        Worker->>Store: updateJob(status="pending", attempts++)
    else Failure (attempts >= MAX_RETRIES)
        Worker->>Store: updateJob(status="dead_letter")
        Worker->>Worker: append to DLQ file
    end
    
    Client->>Handler: GET /jobs/:id
    Handler->>Store: getJob(id)
    Store-->>Handler: job
    Handler-->>Client: {status, result, ...}
```

## Retry and Backoff

When a job fails:

1. Worker increments the attempt count
2. If attempts < MAX_RETRIES (5), job returns to `pending` status
3. Backoff is calculated: `min(BACKOFF_MS * 2^(attempts-1), MAX_BACKOFF_MS)`
4. Next poll cycle picks up the job again

Backoff sequence for defaults: 1s → 2s → 4s → 8s → 16s → 32s → 60s (capped)

After 5 failed attempts, the job is marked `dead_letter` and written to the DLQ file.

## Dead Letter Queue

Jobs that exceed the retry limit are:

1. Marked `status = "dead_letter"` in the database
2. Appended to the DLQ file as JSONL with: id, payload, error, attempts, failedAt

The DLQ file is append-only. Investigate failures by reading this file.

## Idempotency

Clients can provide an `idempotencyKey` when creating a job:

- If the key exists in the database, the existing job is returned (no new job created)
- If the key is new, the job is created normally

This allows safe retries of job creation requests. The key is stored with a UNIQUE constraint.

## Where to Make Changes

### Adding a New Job Type

In `src/main.ts`, register a new processor:

```typescript
worker.registerProcessor("my-type", async (payload) => {
  // Process the job
  return {
    output: { /* result */ },
    durationMs: 0,
  };
});
```

### Adjusting Concurrency

Set `MAX_CONCURRENCY` environment variable. Higher values process more jobs in parallel but consume more resources.

### Changing Retry Behavior

- `MAX_RETRIES`: Maximum attempts before dead letter
- `BACKOFF_MS`: Initial backoff (doubles each retry)
- `MAX_BACKOFF_MS`: Cap on backoff time

### Adding HTTP Endpoints

In `src/handler.ts`, add new routes to the `createHandler` function. The handler has access to the store and queue.

### Modifying the Database Schema

In `src/store.ts`, update the `init()` function. Add migrations for existing databases.

## Note on Legacy Code

`src/legacy-processor.ts` is marked `@deprecated` and is not imported by any other module. Do not use it for new implementations. It can be safely removed.
