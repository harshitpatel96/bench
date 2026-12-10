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

// Update current user's profile
app.patch("/profile", requireAuth, async (c) => {
  const userId = c.get("userId");
  const body = await c.req.json();
  
  // Validate display name if provided
  if (body.display_name !== undefined) {
    const validation = validateDisplayName(body.display_name);
    if (!validation.valid) {
      return c.json({ error: validation.error }, 400);
    }
  }
  
  // Build update query dynamically
  const updates: string[] = [];
  const values: unknown[] = [];
  
  if (body.display_name !== undefined) {
    updates.push("display_name = ?");
    values.push(body.display_name);
  }
  
  if (updates.length === 0) {
    return c.json({ error: "No fields to update" }, 400);
  }
  
  values.push(userId);
  
  await db.query(
    `UPDATE users SET ${updates.join(", ")} WHERE id = ?`,
    values
  );
  
  return c.json({ success: true });
});

// Upload avatar
app.post("/profile/avatar", requireAuth, async (c) => {
  const userId = c.get("userId");
  
  const formData = await c.req.formData();
  const file = formData.get("avatar");
  
  if (!file || !(file instanceof File)) {
    return c.json({ error: "No avatar file provided" }, 400);
  }
  
  // Check file size (max 2MB)
  if (file.size > 2 * 1024 * 1024) {
    return c.json({ error: "Avatar must be under 2MB" }, 400);
  }
  
  // Check content type
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(file.type)) {
    return c.json({ error: "Avatar must be JPEG, PNG, or WebP" }, 400);
  }
  
  // Get old avatar to delete later
  const oldProfile = await db.query(
    "SELECT avatar_url FROM users WHERE id = ?",
    [userId]
  );
  
  // Process and save the new avatar
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  
  const avatarId = await processAvatar(buffer, userId);
  const avatarUrl = `/avatars/${avatarId}.webp`;
  
  // Update user record in a transaction
  try {
    await db.query("BEGIN");
    
    await db.query(
      "UPDATE users SET avatar_url = ? WHERE id = ?",
      [avatarUrl, userId]
    );
    
    await db.query("COMMIT");
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  }
  
  // Clean up old avatar in background (fire and forget)
  if (oldProfile?.avatar_url) {
    deleteOldAvatar(oldProfile.avatar_url);
  }
  
  return c.json({ avatar_url: avatarUrl });
});

export default app;
