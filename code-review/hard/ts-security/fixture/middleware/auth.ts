import type { Context, Next } from "hono";
import { verifyToken } from "../auth/tokens";

export async function requireAuth(c: Context, next: Next) {
  const authHeader = c.req.header("Authorization");
  
  if (!authHeader?.startsWith("Bearer ")) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  
  const token = authHeader.slice(7);
  const userId = await verifyToken(token);
  
  if (!userId) {
    return c.json({ error: "Invalid token" }, 401);
  }
  
  c.set("userId", userId);
  await next();
}
