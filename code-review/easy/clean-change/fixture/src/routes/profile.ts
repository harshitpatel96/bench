import { Hono } from "hono";
import { requireAuth } from "../middleware/auth";
import { db } from "../db";
import { validateDisplayName, processAvatar, deleteOldAvatar } from "../utils/avatar";

const app = new Hono();

// Get current user's profile
app.get("/profile", requireAuth, async (c) => {
  const userId = c.get("userId");
  
  const profile = await db.query(
    "SELECT id, username, display_name, avatar_url, created_at FROM users WHERE id = ?",
    [userId]
  );
  
  if (!profile) {
    return c.json({ error: "User not found" }, 404);
  }
  
  return c.json({ profile });
});

export default app;
