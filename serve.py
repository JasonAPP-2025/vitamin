#!/usr/bin/env python3
"""维生素速查表 PWA 本地预览服务（仅绑定 127.0.0.1）

用法：python3 serve.py [端口]
默认端口 8765，访问 http://127.0.0.1:8765/
为配合 Safari 缓存四件套：所有响应 Cache-Control: no-store，JS 使用 text/javascript。
"""
import http.server
import socketserver
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765

TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.csv': 'text/csv; charset=utf-8',
}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, max-age=0')
        self.send_header('Pragma', 'no-cache')
        super().end_headers()

    def guess_type(self, path):
        ext = Path(path).suffix.lower()
        return TYPES.get(ext, super().guess_type(path))


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == '__main__':
    with Server(('127.0.0.1', PORT), Handler) as httpd:
        print(f'维生素速查表 PWA: http://127.0.0.1:{PORT}/  (Ctrl+C 停止)')
        httpd.serve_forever()
