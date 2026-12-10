import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { Hono } from "hono";
import profileRoutes from "../src/routes/profile";
import { db } from "../src/db";

const app = new Hono();
app.route("/", profileRoutes);

describe("Profile endpoints", () => {
  let testUserId: string;
  
  beforeEach(async () => {
    // Create test user
    const result = await db.query(
      "INSERT INTO users (username, display_name) VALUES (?, ?) RETURNING id",
      [`test_${Date.now()}`, "Test User"]
    );
    testUserId = result.id;
  });
  
  afterEach(async () => {
    // Clean up test user
    await db.query("DELETE FROM users WHERE id = ?", [testUserId]);
  });

  describe("GET /profile", () => {
    test("returns user profile", async () => {
      const res = await app.request("/profile", {
        headers: { "X-User-Id": testUserId }
      });
      
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.profile.username).toBeDefined();
      expect(data.profile.display_name).toBe("Test User");
    });
    
    test("returns 404 for non-existent user", async () => {
      const res = await app.request("/profile", {
        headers: { "X-User-Id": "nonexistent" }
      });
      
      expect(res.status).toBe(404);
    });
  });

  describe("PATCH /profile", () => {
    test("updates display name", async () => {
      const res = await app.request("/profile", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "X-User-Id": testUserId 
        },
        body: JSON.stringify({ display_name: "New Name" })
      });
      
      expect(res.status).toBe(200);
      
      // Verify the update
      const profileRes = await app.request("/profile", {
        headers: { "X-User-Id": testUserId }
      });
      const data = await profileRes.json();
      expect(data.profile.display_name).toBe("New Name");
    });
    
    test("rejects invalid display name characters", async () => {
      const res = await app.request("/profile", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "X-User-Id": testUserId 
        },
        body: JSON.stringify({ display_name: "invalid name!" })
      });
      
      expect(res.status).toBe(400);
    });
    
    test("rejects empty display name", async () => {
      const res = await app.request("/profile", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "X-User-Id": testUserId 
        },
        body: JSON.stringify({ display_name: "" })
      });
      
      expect(res.status).toBe(400);
    });
    
    test("rejects display name over 64 chars", async () => {
      const longName = "a".repeat(65);
      const res = await app.request("/profile", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "X-User-Id": testUserId 
        },
        body: JSON.stringify({ display_name: longName })
      });
      
      expect(res.status).toBe(400);
    });
    
    test("rejects update with no fields", async () => {
      const res = await app.request("/profile", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "X-User-Id": testUserId 
        },
        body: JSON.stringify({})
      });
      
      expect(res.status).toBe(400);
    });
  });

  describe("POST /profile/avatar", () => {
    test("uploads and processes avatar", async () => {
      // Create a minimal valid PNG
      const pngBuffer = Buffer.from([
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, // PNG signature
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, // IHDR chunk
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, // 1x1 image
        0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
        0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, // IDAT chunk
        0x54, 0x08, 0xD7, 0x63, 0xF8, 0xFF, 0xFF, 0x3F,
        0x00, 0x05, 0xFE, 0x02, 0xFE, 0xDC, 0xCC, 0x59,
        0xE7, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, // IEND chunk
        0x44, 0xAE, 0x42, 0x60, 0x82
      ]);
      
      const formData = new FormData();
      formData.append("avatar", new Blob([pngBuffer], { type: "image/png" }), "avatar.png");
      
      const res = await app.request("/profile/avatar", {
        method: "POST",
        headers: { "X-User-Id": testUserId },
        body: formData
      });
      
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.avatar_url).toMatch(/^\/avatars\/[A-Za-z0-9_-]+\.webp$/);
    });
    
    test("rejects file over 2MB", async () => {
      const largeBuffer = Buffer.alloc(2.5 * 1024 * 1024, 0xFF);
      
      const formData = new FormData();
      formData.append("avatar", new Blob([largeBuffer], { type: "image/png" }), "large.png");
      
      const res = await app.request("/profile/avatar", {
        method: "POST",
        headers: { "X-User-Id": testUserId },
        body: formData
      });
      
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("2MB");
    });
    
    test("rejects non-image file", async () => {
      const formData = new FormData();
      formData.append("avatar", new Blob(["text"], { type: "text/plain" }), "file.txt");
      
      const res = await app.request("/profile/avatar", {
        method: "POST",
        headers: { "X-User-Id": testUserId },
        body: formData
      });
      
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("JPEG");
    });
  });
});
