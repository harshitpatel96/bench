/**
 * Job worker with retry and backoff.
 */

import type { Store } from "./store";
import type { Queue } from "./queue";
import type { Job, JobResult, JobPayload } from "./types";
import type { Config } from "./config";
import { writeFileSync, appendFileSync, existsSync, mkdirSync } from "fs";
import { dirname } from "path";

type Processor = (payload: JobPayload) => Promise<JobResult>;

export class Worker {
  private store: Store;
  private queue: Queue;
  private config: Config;
  private processors: Map<string, Processor> = new Map();
  private running: Map<string, Promise<void>> = new Map();
  private stopped = false;

  constructor(store: Store, queue: Queue, config: Config) {
    this.store = store;
    this.queue = queue;
    this.config = config;
  }

  registerProcessor(type: string, processor: Processor): void {
    this.processors.set(type, processor);
  }

  start(): void {
    this.queue.setOnJobReady((job) => this.handleJob(job));
    this.queue.start();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.queue.stop();
    await Promise.all(this.running.values());
  }

  private async handleJob(job: Job): Promise<void> {
    if (this.stopped) return;
    if (this.running.size >= this.config.maxConcurrency) return;

    const promise = this.processJob(job);
    this.running.set(job.id, promise);
    
    try {
      await promise;
    } finally {
      this.running.delete(job.id);
    }
  }

  private async processJob(job: Job): Promise<void> {
    const processor = this.processors.get(job.payload.type);
    if (!processor) {
      this.markFailed(job, `No processor for type: ${job.payload.type}`);
      return;
    }

    // Mark as running
    job.status = "running";
    job.updatedAt = Date.now();
    this.store.updateJob(job);

    try {
      const result = await processor(job.payload);
      job.status = "completed";
      job.result = result;
      job.updatedAt = Date.now();
      this.store.updateJob(job);
    } catch (error) {
      job.attempts += 1;
      
      if (job.attempts >= this.config.maxRetries) {
        this.moveToDeadLetter(job, error);
      } else {
        this.scheduleRetry(job);
      }
    }
  }

  private markFailed(job: Job, error: string): void {
    job.status = "failed";
    job.error = error;
    job.updatedAt = Date.now();
    this.store.updateJob(job);
  }

  private scheduleRetry(job: Job): void {
    const backoff = Math.min(
      this.config.backoffMs * Math.pow(2, job.attempts - 1),
      this.config.maxBackoffMs
    );
    
    job.status = "pending";
    job.error = undefined;
    job.updatedAt = Date.now();
    this.store.updateJob(job);
    
    // Note: In production, you'd use a delayed queue or scheduler
    // This simplified version just resets to pending for immediate retry
  }

  private moveToDeadLetter(job: Job, error: unknown): void {
    job.status = "dead_letter";
    job.error = error instanceof Error ? error.message : String(error);
    job.updatedAt = Date.now();
    this.store.updateJob(job);
    
    // Also write to dead letter file
    const dlqPath = this.config.dlqPath;
    const dir = dirname(dlqPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    
    const entry = {
      id: job.id,
      payload: job.payload,
      error: job.error,
      attempts: job.attempts,
      failedAt: job.updatedAt,
    };
    
    appendFileSync(dlqPath, JSON.stringify(entry) + "\n");
  }
}
