import * as crypto from "crypto";
import * as path from "path";
import * as fs from "fs/promises";
import Sharp from "sharp";

const AVATARS_DIR = "./uploads/avatars";

// Display name validation
const DISPLAY_NAME_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function validateDisplayName(name: string): { valid: boolean; error?: string } {
  if (typeof name !== "string") {
    return { valid: false, error: "Display name must be a string" };
  }
  
  if (name.length === 0) {
    return { valid: false, error: "Display name cannot be empty" };
  }
  
  if (name.length > 64) {
    return { valid: false, error: "Display name must be 64 characters or less" };
  }
  
  if (!DISPLAY_NAME_REGEX.test(name)) {
    return { valid: false, error: "Display name can only contain letters, numbers, underscores, and hyphens" };
  }
  
  return { valid: true };
}

// Process avatar image: resize, convert to WebP, save
export async function processAvatar(buffer: Buffer, userId: string): Promise<string> {
  // Ensure avatars directory exists
  await fs.mkdir(AVATARS_DIR, { recursive: true });
  
  // Generate unique ID for the avatar
  const avatarId = crypto.randomBytes(16).toString("base64url");
  
  // Process image: resize to 256x256, convert to WebP
  await Sharp(buffer)
    .resize(256, 256, { fit: "cover" })
    .webp({ quality: 85 })
    .toFile(path.join(AVATARS_DIR, `${avatarId}.webp`));
  
  return avatarId;
}

// Delete an old avatar file
export async function deleteOldAvatar(avatarUrl: string): Promise<void> {
  // Extract filename from URL
  const filename = path.basename(avatarUrl);
  const filepath = path.join(AVATARS_DIR, filename);
  
  try {
    await fs.unlink(filepath);
  } catch (err) {
    // Log but don't throw - old avatars get cleaned up eventually
    console.error(`Failed to delete old avatar ${filename}:`, err);
  }
}
