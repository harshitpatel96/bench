import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { requireAuth } from "../middleware/auth";
import { db } from "../db";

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

export default app;
