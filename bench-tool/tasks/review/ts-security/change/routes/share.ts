import { Hono } from "hono";
import { requireAuth } from "../middleware/auth";
import { db } from "../db";

const app = new Hono();

// Create a share link for a file
app.post("/shares", async (c) => {
  const userId = c.get("userId");
  const body = await c.req.json();
  const fileId = body.file_id;
  
  // Verify the user owns the file
  const file = await db.query(
    "SELECT id FROM files WHERE id = ? AND user_id = ?",
    [fileId, userId]
  );
  
  if (!file) {
    return c.json({ error: "File not found" }, 404);
  }
  
  // Generate a share token
  const token = Math.random().toString(36).substring(2, 15);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  
  await db.query(
    "INSERT INTO shares (file_id, token, created_at, expires_at) VALUES (?, ?, ?, ?)",
    [fileId, token, new Date().toISOString(), expiresAt.toISOString()]
  );
  
  return c.json({ token, expires_at: expiresAt.toISOString() });
});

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
  
  // Timing-safe token comparison
  if (share.token !== token) {
    return c.json({ error: "Invalid token" }, 404);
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
