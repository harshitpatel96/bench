/**
 * SQLite-based job store using Bun's built-in sqlite.
 */

import { Database } from "bun:sqlite";
import type { Job, JobStatus, JobResult } from "./types";

export class Store {
  private db: Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.init();
  }

  private init(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'pending',
        payload TEXT NOT NULL,
        result TEXT,
        error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        idempotency_key TEXT UNIQUE
      )
    `);
    
    this.db.run(`
      CREATE INDEX IF NOT EXISTS idx_status ON jobs(status)
    `);
    
    this.db.run(`
      CREATE INDEX IF NOT EXISTS idx_idempotency ON jobs(idempotency_key)
    `);
  }

  createJob(job: Job): void {
    const stmt = this.db.prepare(`
      INSERT INTO jobs (id, status, payload, created_at, updated_at, idempotency_key)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      job.id,
      job.status,
      JSON.stringify(job.payload),
      job.createdAt,
      job.updatedAt,
      job.idempotencyKey || null
    );
  }

  getJob(id: string): Job | null {
    const stmt = this.db.prepare("SELECT * FROM jobs WHERE id = ?");
    const row = stmt.get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToJob(row) : null;
  }

  findByStatus(status: JobStatus): Job[] {
    const stmt = this.db.prepare("SELECT * FROM jobs WHERE status = ?");
    const rows = stmt.all(status) as Record<string, unknown>[];
    return rows.map(r => this.rowToJob(r));
  }

  updateJob(job: Job): void {
    const stmt = this.db.prepare(`
      UPDATE jobs SET
        status = ?,
        result = ?,
        error = ?,
        attempts = ?,
        updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      job.status,
      job.result ? JSON.stringify(job.result) : null,
      job.error || null,
      job.attempts,
      job.updatedAt,
      job.id
    );
  }

  findByIdempotencyKey(key: string): Job | null {
    const stmt = this.db.prepare("SELECT * FROM jobs WHERE idempotency_key = ?");
    const row = stmt.get(key) as Record<string, unknown> | undefined;
    return row ? this.rowToJob(row) : null;
  }

  private rowToJob(row: Record<string, unknown>): Job {
    return {
      id: row.id as string,
      status: row.status as JobStatus,
      payload: JSON.parse(row.payload as string),
      result: row.result ? JSON.parse(row.result as string) : undefined,
      error: row.error as string | undefined,
      attempts: row.attempts as number,
      createdAt: row.created_at as number,
      updatedAt: row.updated_at as number,
      idempotencyKey: row.idempotency_key as string | undefined,
    };
  }

  close(): void {
    this.db.close();
  }
}
