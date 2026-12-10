/**
 * Main entry point for the job processing service.
 */

import { loadConfig } from "./config";
import { Store } from "./store";
import { Queue } from "./queue";
import { Worker } from "./worker";
import { createHandler } from "./handler";

const config = loadConfig();
const store = new Store(config.dbPath);
const queue = new Queue(store, config.pollIntervalMs);
const worker = new Worker(store, queue, config);

// Register example processor
worker.registerProcessor("echo", async (payload) => {
  return {
    output: payload.data,
    durationMs: 0,
  };
});

worker.registerProcessor("sleep", async (payload) => {
  const ms = payload.data.ms as number;
  await new Promise((resolve) => setTimeout(resolve, ms));
  return {
    output: { slept: ms },
    durationMs: ms,
  };
});

const handler = createHandler(store, queue);

console.log(`Starting job service on port ${config.port}`);
console.log(`Max concurrency: ${config.maxConcurrency}`);
console.log(`Max retries: ${config.maxRetries}`);

const server = Bun.serve({
  port: config.port,
  fetch: handler,
});

// Graceful shutdown
process.on("SIGTERM", async () => {
  console.log("Shutting down...");
  await worker.stop();
  store.close();
  server.stop();
  process.exit(0);
});

worker.start();
