/**
 * Shared types for the job processing service.
 */

export type JobStatus = 
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "dead_letter";

export interface JobPayload {
  /** Type of job to process */
  type: string;
  /** Job-specific data */
  data: Record<string, unknown>;
}

export interface JobResult {
  /** Output data from successful job */
  output: Record<string, unknown>;
  /** Processing time in milliseconds */
  durationMs: number;
}

export interface Job {
  /** Unique job identifier */
  id: string;
  /** Current job status */
  status: JobStatus;
  /** Job input data */
  payload: JobPayload;
  /** Result after successful completion */
  result?: JobResult;
  /** Error message if failed */
  error?: string;
  /** Number of processing attempts */
  attempts: number;
  /** Creation timestamp (Unix ms) */
  createdAt: number;
  /** Last update timestamp (Unix ms) */
  updatedAt: number;
  /** Optional idempotency key for deduplication */
  idempotencyKey?: string;
}

export interface CreateJobRequest {
  payload: JobPayload;
  idempotencyKey?: string;
}

export interface CreateJobResponse {
  jobId: string;
  status: JobStatus;
}
