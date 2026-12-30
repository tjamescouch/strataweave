"""Runs a page of test/browser/ in a headless Chrome and returns what it posts back.

`PYTHONPATH=src python3 test/chrome.py` measures the studio's frame rate on this machine.
"""
from __future__ import annotations

import http.server
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading

ROOT = pathlib.Path(__file__).resolve().parent.parent
MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# STRATAWEAVE_SOFTWARE_GPU=1 draws on the processor, as CI must. Which flags reach a WebGPU adapter depends on the version
# and system, and an adapter can be offered and then crash, so the first set that offers one and keeps it is used.
SOFTWARE = [
    ["--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--disable-vulkan-surface"],
    ["--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    ["--enable-features=Vulkan", "--use-angle=vulkan", "--disable-vulkan-surface", "--ignore-gpu-blocklist"],
    ["--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--disable-vulkan-surface", "--ignore-gpu-blocklist"],
    ["--use-webgpu-adapter=swiftshader", "--use-angle=vulkan", "--enable-features=Vulkan", "--disable-vulkan-surface", "--ignore-gpu-blocklist"],
    ["--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu-compositing"],
]
SOFTWARE_GL = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def software() -> bool:
    return bool(os.environ.get("STRATAWEAVE_SOFTWARE_GPU"))


def find() -> str | None:
    named = [shutil.which(n) for n in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome")]
    return os.environ.get("CHROME") or next((n for n in named if n), None) or (MAC if os.path.exists(MAC) else None)


_adapter_flags: list[str] | None = None
canvas_reaches_page = True   # False where Chrome's software path copies a WebGPU canvas to the page as a blank
refused: list[str] = []      # why each set of flags was passed over


def flags_for(backend: str) -> list[str] | None:
    """Chrome flags that give this backend, or None when a software WebGPU adapter cannot be had."""
    global _adapter_flags, canvas_reaches_page
    if not software():
        return []
    if backend == "webgl2":
        return ["--no-sandbox", *SOFTWARE_GL]
    if _adapter_flags is None:
        _adapter_flags = []
        for flags in SOFTWARE:
            try:
                got = run({"mode": "probe", "backend": "webgpu"}, ["--no-sandbox", *flags], timeout=90)
            except (TimeoutError, RuntimeError) as e:
                refused.append(f"{' '.join(flags)}\n    {e}")
                continue
            if got["adapter"] and (got["shows"] or not _adapter_flags):
                _adapter_flags, canvas_reaches_page = ["--no-sandbox", *flags], got["shows"]
            if got["adapter"] and got["shows"]:
                break
            refused.append(f"{' '.join(flags)}\n    {'the canvas reaches the page blank' if got['adapter'] else got['why']}\n    {got['log']}")
        print("\n".join(["", "Passed over:", *refused, f"Used for WebGPU: {' '.join(_adapter_flags) or 'nothing'}; the canvas {'reaches' if canvas_reaches_page else 'does not reach'} the page"]), file=sys.stderr)
    return _adapter_flags or None


def run(job: dict, extra: list[str] = [], timeout: float = 300) -> dict:
    """The page's JSON answer, with the files it sent under "files" and the paths it asked for under "paths"."""
    done, answer, files, paths = threading.Event(), {}, {}, []

    class Handler(http.server.SimpleHTTPRequestHandler):
        extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

        def __init__(self, *a):
            super().__init__(*a, directory=str(ROOT))

        def log_message(self, *a):
            pass

        def do_GET(self):
            paths.append(self.path)
            if self.path != "/job":
                return super().do_GET()
            body = json.dumps(job).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            if self.path == "/answer":
                answer.update(json.loads(body))
            else:
                files[self.path.removeprefix("/file/")] = body
            self.send_response(204)
            self.end_headers()
            if self.path == "/answer":
                done.set()

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    flags = ["--headless=new", "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", "--password-store=basic", "--disable-background-timer-throttling", "--enable-unsafe-webgpu", "--hide-scrollbars", "--window-size=1600,1100", "--enable-logging=stderr", *extra]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home, tempfile.TemporaryFile("w+", errors="replace") as said:
        chrome = subprocess.Popen([find(), *flags, f"--user-data-dir={home}", f"http://127.0.0.1:{server.server_port}/test/browser/studio.html"], stdout=subprocess.DEVNULL, stderr=said)
        try:
            if not done.wait(timeout):
                raise TimeoutError(f"Chrome did not answer within {timeout} s")
        finally:
            chrome.terminate()
            chrome.wait(20)
            server.shutdown()
            server.server_close()
        said.seek(0)
        log = "\n    ".join([line.strip()[:300] for line in said if re.search("gpu|vulkan|dawn|angle|swiftshader|FATAL|signal", line, re.I) and "CONSOLE" not in line][-12:])
    if "error" in answer:
        raise RuntimeError(answer["error"])
    return {**answer, "log": log, "files": files, "paths": paths}


if __name__ == "__main__":
    for name in ("webgpu", "webgl2"):
        got = run({"mode": "fps", "backend": name})
        print(f"{got['backend']} on {got['gpu']}")
        for r in got["rates"]:
            print(f"  {r['preset']:<11} {r['size']:>11}  {r['fps']:5.1f} fps shown, slowest 1% {r['slow']:5.1f} ms   {r['ms']:6.2f} ms of drawing at 1920 x 1080")
