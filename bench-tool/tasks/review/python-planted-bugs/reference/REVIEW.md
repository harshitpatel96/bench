Verdict: request changes

## Findings

### server.py:68-71 — Critical — SQL Injection Vulnerability

The search query uses an f-string to interpolate user input directly into SQL:
```python
cursor.execute(f"SELECT id, username, email FROM users WHERE username LIKE '%{query}%' ORDER BY id LIMIT ? OFFSET ?", (limit, offset))
```

User input must never be interpolated into SQL queries. An attacker can craft a query like `%' OR 1=1 --` to exfiltrate data or modify the database.

**Fix**: Use parameterized queries:
```python
cursor.execute(
    "SELECT id, username, email FROM users WHERE username LIKE ? ORDER BY id LIMIT ? OFFSET ?",
    (f"%{query}%", limit, offset)
)
```

### server.py:81 — Critical — SQL Injection in COUNT Query

Same SQL injection vulnerability:
```python
cursor.execute(f"SELECT COUNT(*) FROM users WHERE username LIKE '%{query}%'")
```

**Fix**: Parameterize the query:
```python
cursor.execute("SELECT COUNT(*) FROM users WHERE username LIKE ?", (f"%{query}%",))
```

### server.py:94-95 — High — Exception Message Leaks to Client

```python
self._send_json(500, {"error": str(e)})
```

Returns the raw exception text to the client. This can leak internal details like SQL errors, file paths, or stack traces to attackers.

**Fix**: Log the exception and return a generic error:
```python
except Exception as e:
    logger.error(f"Error in _handle_list_users: {e}")
    self._send_json(500, {"error": "Internal server error"})
```

### server.py:61 — Medium — Unhandled ValueError on Invalid Page

`int(page)` will raise a `ValueError` if the user passes a non-numeric page parameter (e.g., `?page=abc`), resulting in a 500 error. The API should return a 400 Bad Request with a helpful error message.

**Fix**: Validate page input:
```python
try:
    page_num = int(page)
    if page_num < 1:
        raise ValueError
except ValueError:
    self._send_json(400, {"error": "page must be a positive integer"})
    return
offset = (page_num - 1) * limit
```

### server.py:61 — Medium — Negative Page Not Validated

If `page=0` or negative, the offset calculation produces a negative value. SQLite may behave unexpectedly with negative offsets. The API should validate that page is at least 1.

**Fix**: Same as above - validate `page_num >= 1`.

### server.py:46 — Medium — Mutable Default Argument

The function signature has `filters={}` as a default argument. Mutable defaults are shared across all calls, which can cause subtle bugs if the dict is ever modified.

**Fix**: Use `None` as the default:
```python
def _handle_list_users(self, parsed, filters=None):
    if filters is None:
        filters = {}
```

## Summary

Two critical SQL injection vulnerabilities, one high-severity information leak, and three medium issues (input validation and mutable default). The security bugs must be fixed before merging.
