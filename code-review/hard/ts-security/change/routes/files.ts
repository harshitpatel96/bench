import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { requireAuth } from "../middleware/auth";
import { db } from "../db";
import * as path from "path";
import * as fs from "fs/promises";

const app = new Hono();

const FILES_DIR = "./uploads";

// List files for the current user
app.get("/files", requireAuth, async (c) => {
  const userId = c.get("userId");
  const files = await db.query(
    "SELECT id, filename, size, created_at FROM files WHERE user_id = ?",
    [userId]
  );
  return c.json({ files });
});

// Get file metadata
app.get("/files/:id", requireAuth, async (c) => {
  const userId = c.get("userId");
  const fileId = c.req.param("id");
  
  const file = await db.query(
    "SELECT id, filename, size, created_at FROM files WHERE id = ? AND user_id = ?",
    [fileId, userId]
  );
  
  if (!file) {
    return c.json({ error: "File not found" }, 404);
  }
  
  return c.json({ file });
});

// Download a file
app.get("/files/:id/download", requireAuth, async (c) => {
  const userId = c.get("userId");
  const fileId = c.req.param("id");
  
  const file = await db.query(
    "SELECT id, filename FROM files WHERE id = ? AND user_id = ?",
    [fileId, userId]
  );
  
  if (!file) {
    return c.json({ error: "File not found" }, 404);
  }
  
  const filepath = path.join(FILES_DIR, file.filename);
  
  try {
    await fs.access(filepath);
  } catch {
    return c.json({ error: "File not found on disk" }, 404);
  }
  
  // Log the download (fire and forget)
  logDownload(fileId);
  
  return new Response(Bun.file(filepath));
});

// Delete a file
app.delete("/files/:id", requireAuth, async (c) => {
  const userId = c.get("userId");
  const fileId = c.req.param("id");
  
  const file = await db.query(
    "SELECT filename FROM files WHERE id = ? AND user_id = ?",
    [fileId, userId]
  );
  
  if (!file) {
    return c.json({ error: "File not found" }, 404);
  }
  
  await db.query("DELETE FROM files WHERE id = ?", [fileId]);
  await Bun.file(`${FILES_DIR}/${file.filename}`).delete();
  
  return c.json({ success: true });
});

async function logDownload(fileId: string) {
  await db.query(
    "INSERT INTO download_logs (file_id, downloaded_at) VALUES (?, ?)",
    [fileId, new Date().toISOString()]
  );
}

export default app;
