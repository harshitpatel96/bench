/**
 * Job queue manager. Coordinates between the HTTP handler and workers.
 */

import type { Store } from "./store";
import type { Job, JobStatus } from "./types";

export class Queue {
  private store: Store;
  private pollIntervalMs: number;
  private pollTimer: Timer | null = null;
  private onJobReady: ((job: Job) => void) | null = null;

  constructor(store: Store, pollIntervalMs: number) {
    this.store = store;
    this.pollIntervalMs = pollIntervalMs;
  }

  enqueue(job: Job): void {
    this.store.createJob(job);
  }

  setOnJobReady(callback: (job: Job) => void): void {
    this.onJobReady = callback;
  }

  start(): void {
    this.pollTimer = setInterval(() => this.poll(), this.pollIntervalMs);
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private poll(): void {
    const pending = this.store.findByStatus("pending");
    for (const job of pending) {
      if (this.onJobReady) {
        this.onJobReady(job);
      }
    }
  }

  getStats(): { pending: number; running: number; failed: number } {
    return {
      pending: this.store.findByStatus("pending").length,
      running: this.store.findByStatus("running").length,
      failed: this.store.findByStatus("failed").length,
    };
  }
}
