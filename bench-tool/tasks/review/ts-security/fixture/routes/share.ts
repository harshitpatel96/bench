import { Hono } from "hono";
import { requireAuth } from "../middleware/auth";
import { db } from "../db";

const app = new Hono();

// Get share info by token
app.get("/shares/:token", async (c) => {
  const token = c.req.param("token");
  
  const share = await db.query(
    "SELECT id, file_id, created_at, expires_at FROM shares WHERE token = ?",
    [token]
  );
  
  if (!share || new Date(share.expires_at) < new Date()) {
    return c.json({ error: "Share not found or expired" }, 404);
  }
  
  // Get the file info
  const file = await db.query(
    "SELECT id, filename, size FROM files WHERE id = ?",
    [share.file_id]
  );
  
  return c.json({ share, file });
});

// Delete a share
app.delete("/shares/:id", requireAuth, async (c) => {
  const userId = c.get("userId");
  const shareId = c.req.param("id");
  
  const share = await db.query(
    `SELECT s.id FROM shares s
     JOIN files f ON s.file_id = f.id
     WHERE s.id = ? AND f.user_id = ?`,
    [shareId, userId]
  );
  
  if (!share) {
    return c.json({ error: "Share not found" }, 404);
  }
  
  await db.query("DELETE FROM shares WHERE id = ?", [shareId]);
  
  return c.json({ success: true });
});

export default app;
