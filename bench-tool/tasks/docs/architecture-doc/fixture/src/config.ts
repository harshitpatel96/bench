/**
 * Service configuration loaded from environment variables.
 */

export interface Config {
  /** HTTP server port */
  port: number;
  /** Maximum concurrent jobs */
  maxConcurrency: number;
  /** Job queue poll interval in milliseconds */
  pollIntervalMs: number;
  /** Maximum retry attempts per job */
  maxRetries: number;
  /** Initial backoff in milliseconds */
  backoffMs: number;
  /** Maximum backoff cap in milliseconds */
  maxBackoffMs: number;
  /** Database path */
  dbPath: string;
  /** Dead letter queue path */
  dlqPath: string;
}

export function loadConfig(): Config {
  return {
    port: parseInt(process.env.PORT || "3000", 10),
    maxConcurrency: parseInt(process.env.MAX_CONCURRENCY || "4", 10),
    pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS || "1000", 10),
    maxRetries: parseInt(process.env.MAX_RETRIES || "5", 10),
    backoffMs: parseInt(process.env.BACKOFF_MS || "1000", 10),
    maxBackoffMs: parseInt(process.env.MAX_BACKOFF_MS || "60000", 10),
    dbPath: process.env.DB_PATH || "./data/jobs.db",
    dlqPath: process.env.DLQ_PATH || "./data/dead-letter.jsonl",
  };
}
