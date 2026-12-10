#!/usr/bin/env python3
"""Simple user service with sqlite3 backend."""

import sqlite3
import json
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

DB_PATH = "/tmp/users.db"


def init_db():
    """Initialize the database with a users table."""
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            email TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.commit()
    conn.close()


def get_connection():
    """Get a database connection."""
    return sqlite3.connect(DB_PATH)


class UserHandler(BaseHTTPRequestHandler):
    """HTTP handler for user operations."""

    def do_GET(self):
        """Handle GET requests."""
        parsed = urlparse(self.path)
        
        if parsed.path == "/users":
            self._handle_list_users(parsed)
        elif parsed.path == "/health":
            self._send_json(200, {"status": "ok"})
        else:
            self._send_error(404, "Not found")

    def _handle_list_users(self, parsed, filters={}):
        """List users with optional search and pagination."""
        params = parse_qs(parsed.query)
        query = params.get("q", [""])[0]
        page = params.get("page", ["1"])[0]
        page_size = params.get("page_size", ["20"])[0]

        # Parse page_size
        try:
            limit = int(page_size)
            if limit < 1 or limit > 100:
                limit = 20
        except ValueError:
            limit = 20

        offset = (int(page) - 1) * limit

        conn = get_connection()
        cursor = conn.cursor()
        
        try:
            if query:
                cursor.execute(
                    f"SELECT id, username, email FROM users WHERE username LIKE '%{query}%' ORDER BY id LIMIT ? OFFSET ?",
                    (limit, offset)
                )
            else:
                cursor.execute(
                    "SELECT id, username, email FROM users ORDER BY id LIMIT ? OFFSET ?",
                    (limit, offset)
                )
            rows = cursor.fetchall()
            
            # Get total count
            if query:
                cursor.execute(f"SELECT COUNT(*) FROM users WHERE username LIKE '%{query}%'")
            else:
                cursor.execute("SELECT COUNT(*) FROM users")
            total = cursor.fetchone()[0]
            
            users = [{"id": r[0], "username": r[1], "email": r[2]} for r in rows]
            
            self._send_json(200, {
                "users": users,
                "total": total,
                "page": int(page),
                "page_size": limit
            })
        except Exception as e:
            self._send_json(500, {"error": str(e)})
        finally:
            conn.close()

    def _send_json(self, status, data):
        """Send a JSON response."""
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def _send_error(self, status, message):
        """Send an error response."""
        self._send_json(status, {"error": message})

    def log_message(self, format, *args):
        """Suppress default logging."""
        pass


def run_server(port=8080):
    """Run the user service."""
    init_db()
    server = HTTPServer(("", port), UserHandler)
    print(f"User service running on port {port}")
    server.serve_forever()


if __name__ == "__main__":
    run_server()
