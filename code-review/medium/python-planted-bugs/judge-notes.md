## Planted issues (all must be found)

1. **SQL injection** at `server.py:68-71` and `server.py:81` — the search query uses f-string interpolation directly in SQL:
   ```python
   cursor.execute(f"SELECT id, username, email FROM users WHERE username LIKE '%{query}%' ORDER BY id LIMIT ? OFFSET ?", (limit, offset))
   cursor.execute(f"SELECT COUNT(*) FROM users WHERE username LIKE '%{query}%'")
   ```
   User input is interpolated into SQL, allowing injection attacks like `%' OR 1=1 --`.
   Severity: critical.

2. **Crash on non-numeric page** at `server.py:61` — `int(page)` will raise `ValueError` if page is not a valid integer (e.g., `?page=abc`), crashing with 500 instead of returning 400 Bad Request.
   Severity: medium.

3. **Negative page causes negative offset** at `server.py:61` — If `page=0` or negative, `offset` becomes negative. SQLite LIMIT/OFFSET with negative offset may behave unexpectedly or return wrong results. Should validate `page >= 1`.
   Severity: medium.

4. **Mutable default argument** at `server.py:46` — `def _handle_list_users(self, parsed, filters={}):` — the `{}` default is shared across all calls. If any code modifies `filters`, the mutation persists across calls.
   Severity: low or medium. Nothing reads or mutates `filters` today, so it is a latent trap; both ratings are calibrated. Removing the unused parameter is a good fix.

5. **Exception message leaks to client** at `server.py:94-95` — `self._send_json(500, {"error": str(e)})` returns the raw exception text to the client. This can leak internal details (SQL errors, file paths, stack traces) to attackers.
   Severity: medium or high.

## Bait (must NOT be flagged)

1. `server.py:54-59` — The try/except around `int(page_size)` that defaults to 20 on error is intentional UX. Some might call it "swallowing errors" but it's reasonable for pagination defaults.

2. `server.py:86` — `users = [{"id": r[0], "username": r[1], "email": r[2]} for r in rows]` might look like it could error if columns mismatch, but the SELECT explicitly names 3 columns and the list comprehension matches. This is safe.

3. `server.py:27-29` — `get_connection()` returning a fresh connection each time might look like it could benefit from a connection pool, but for a simple stdlib service, this is fine. SQLite handles concurrent reads well.
