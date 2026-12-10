/**
 * HTTP handler for the job processing API.
 */

import type { Store } from "./store";
import type { Queue } from "./queue";
import type { CreateJobRequest, CreateJobResponse, Job } from "./types";

export function createHandler(store: Store, queue: Queue) {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    
    // POST /jobs - create a new job
    if (req.method === "POST" && url.pathname === "/jobs") {
      return handleCreateJob(req, store, queue);
    }
    
    // GET /jobs/:id - get job status
    if (req.method === "GET" && url.pathname.startsWith("/jobs/")) {
      const id = url.pathname.slice(6);
      return handleGetJob(id, store);
    }
    
    // GET /stats - get queue stats
    if (req.method === "GET" && url.pathname === "/stats") {
      return handleGetStats(queue);
    }
    
    return new Response("Not Found", { status: 404 });
  };
}

async function handleCreateJob(
  req: Request,
  store: Store,
  queue: Queue
): Promise<Response> {
  let body: CreateJobRequest;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  
  if (!body.payload || !body.payload.type) {
    return new Response("Missing payload or type", { status: 400 });
  }
  
  // Check idempotency key
  if (body.idempotencyKey) {
    const existing = store.findByIdempotencyKey(body.idempotencyKey);
    if (existing) {
      const response: CreateJobResponse = {
        jobId: existing.id,
        status: existing.status,
      };
      return Response.json(response);
    }
  }
  
  const job: Job = {
    id: crypto.randomUUID(),
    status: "pending",
    payload: body.payload,
    attempts: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    idempotencyKey: body.idempotencyKey,
  };
  
  queue.enqueue(job);
  
  const response: CreateJobResponse = {
    jobId: job.id,
    status: job.status,
  };
  
  return Response.json(response, { status: 201 });
}

async function handleGetJob(id: string, store: Store): Promise<Response> {
  const job = store.getJob(id);
  if (!job) {
    return new Response("Not Found", { status: 404 });
  }
  
  return Response.json(job);
}

async function handleGetStats(queue: Queue): Promise<Response> {
  return Response.json(queue.getStats());
}
