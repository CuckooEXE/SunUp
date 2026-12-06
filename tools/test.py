#!/usr/bin/env python3
"""Run the browser tests in tests/ and report the result in the terminal.

    python3 tools/test.py                    # every suite, in your default browser
    python3 tools/test.py fiver site         # only these suites
    python3 tools/test.py --grep share       # only tests whose name contains "share"
    python3 tools/test.py --browser Safari   # a particular macOS app (or a command on other systems)
    python3 tools/test.py --browser none     # just serve and wait: open the printed URL yourself

Standard library only. The script serves the site on its own port (so the tests get their own
browser storage, apart from anything you have played on another port), opens tests/index.html
with ?report=1, and waits for the page to post its results back. Exit status: 0 all passed,
1 failures, 2 nothing reported before the timeout.
"""
import argparse
import functools
import json
import platform
import subprocess
import sys
import threading
import urllib.parse
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Server(ThreadingHTTPServer):
    request_queue_size = 128      # tests fetch dozens of small files at once; the default queue of 5 drops some
    daemon_threads = True


class State:
    def __init__(self):
        self.done = threading.Event()
        self.summary = None
        self.seen = 0


def make_handler(state, quiet):
    class Handler(SimpleHTTPRequestHandler):
        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, fmt, *args):
            pass

        def copyfile(self, source, outputfile):
            try:
                super().copyfile(source, outputfile)
            except (BrokenPipeError, ConnectionResetError):
                pass          # the browser moved on to the next page before this file finished

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length > 20 * 1024 * 1024:
                self.send_error(413)
                return
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except ValueError:
                self.send_error(400)
                return
            if self.path == "/__progress":
                state.seen += 1
                if not quiet:
                    print_result(body)
            elif self.path == "/__results":
                state.summary = body
                state.done.set()
            else:
                self.send_error(404)
                return
            self.send_response(204)
            self.end_headers()

    return Handler


def print_result(res):
    mark = "ok  " if res.get("ok") else "FAIL"
    print("  %s %-12s %s  (%d ms)" % (mark, res.get("suite", ""), res.get("name", ""), res.get("ms", 0)))
    if not res.get("ok"):
        for line in str(res.get("error", "")).splitlines():
            print("         " + line)
        if res.get("where"):
            print("         at page: " + res["where"])
    sys.stdout.flush()


def open_browser(url, browser):
    if browser == "none":
        return
    if browser == "default":
        webbrowser.open(url)
    elif platform.system() == "Darwin":
        subprocess.Popen(["open", "-a", browser, url])
    else:
        subprocess.Popen([browser, url])


def main():
    ap = argparse.ArgumentParser(description="Run the SunUp browser tests.")
    ap.add_argument("suites", nargs="*", help="suite names to run (default: all)")
    ap.add_argument("--grep", default="", help="only tests whose name contains this text")
    ap.add_argument("--port", type=int, default=8799)
    ap.add_argument("--browser", default="default", help='"default", "none", or a browser app/command')
    ap.add_argument("--size", choices=["phone", "desktop"], default="phone", help="size of the page under test")
    ap.add_argument("--timeout", type=int, default=900, help="seconds to wait for the run to finish")
    ap.add_argument("--quiet", action="store_true", help="print only failures and the summary")
    args = ap.parse_args()

    state = State()
    handler = functools.partial(make_handler(state, args.quiet), directory=str(ROOT))
    try:
        server = Server(("127.0.0.1", args.port), handler)
    except OSError as exc:
        print("Cannot listen on port %d (%s). Try --port." % (args.port, exc))
        return 2
    threading.Thread(target=server.serve_forever, daemon=True).start()

    query = {"report": "1"}
    if args.suites:
        query["only"] = ",".join(args.suites)
    if args.grep:
        query["grep"] = args.grep
    if args.size == "desktop":
        query["size"] = "desktop"
    url = "http://127.0.0.1:%d/tests/?%s" % (args.port, urllib.parse.urlencode(query))
    print("SunUp tests: " + url)
    if args.browser == "none":
        print("Open that address in a browser; waiting up to %d s for it to report back." % args.timeout)
    sys.stdout.flush()
    open_browser(url, args.browser)

    try:
        finished = state.done.wait(args.timeout)
    except KeyboardInterrupt:
        print("\nInterrupted.")
        return 2
    server.shutdown()
    if not finished:
        print("No result after %d s (%d tests had reported). Is the browser window still open and in front?" % (args.timeout, state.seen))
        return 2

    s = state.summary
    failed = [r for r in s.get("results", []) if not r.get("ok")]
    if args.quiet or failed:
        if failed:
            print("\nFailures:")
        for r in failed:
            print_result(r)
    print("\n%s: %d of %d passed in %.1f s" % (
        "FAILED" if s.get("failed") else "PASSED", s.get("passed", 0), s.get("total", 0), s.get("ms", 0) / 1000.0))
    if s.get("error"):
        print(s["error"])
    return 1 if s.get("failed") else 0


if __name__ == "__main__":
    sys.exit(main())
