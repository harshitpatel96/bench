/**
 * Legacy batch processor for bulk operations.
 * 
 * This module provides batch processing capabilities for the v1 API.
 * It handles bulk import and export operations with progress tracking.
 * 
 * @deprecated Use the queue-based processor instead for new implementations.
 */

import type { JobPayload, JobResult } from "./types";

interface BatchItem {
  id: string;
  data: Record<string, unknown>;
}

interface BatchResult {
  successful: string[];
  failed: string[];
}

export async function processBatch(
  items: BatchItem[],
  processor: (item: BatchItem) => Promise<void>
): Promise<BatchResult> {
  const successful: string[] = [];
  const failed: string[] = [];

  for (const item of items) {
    try {
      await processor(item);
      successful.push(item.id);
    } catch {
      failed.push(item.id);
    }
  }

  return { successful, failed };
}

export function createBatchPayload(
  items: BatchItem[]
): JobPayload {
  return {
    type: "batch",
    data: { items },
  };
}
