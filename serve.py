#!/usr/bin/env python3
"""Serve Filmlab on http://localhost:8000 (or the port given) without browser caching,
so a new version is always picked up on reload.

    python3 serve.py [port]
"""
import http.server
import os
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


os.chdir(os.path.dirname(os.path.abspath(__file__)))
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
print(f"Filmlab: http://localhost:{port}  (Ctrl+C to stop)")
http.server.ThreadingHTTPServer(("", port), NoCache).serve_forever()
