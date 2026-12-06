#!/usr/bin/env python3
"""Serve the site locally: python3 tools/serve.py [port]  ->  http://localhost:8765/"""
import functools
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass              # the browser stopped loading this file; nothing to do


class Server(ThreadingHTTPServer):
    request_queue_size = 128      # a page (or a test) may ask for dozens of files at once
    daemon_threads = True


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = functools.partial(Handler, directory=str(ROOT))
    print("Serving %s at http://localhost:%d/" % (ROOT, port))
    Server(("127.0.0.1", port), handler).serve_forever()


if __name__ == "__main__":
    main()
