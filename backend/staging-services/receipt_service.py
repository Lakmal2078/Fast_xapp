"""Private staging service handlers. Deploy behind authenticated ingress."""
import io
import json
import os
import re
import socket
import struct
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BYTES = 255_000
MAX_SIDE = 2048
MAX_PIXELS = MAX_SIDE * MAX_SIDE
METADATA = ("http://metadata.google.internal/computeMetadata/v1/instance/"
            "service-accounts/default/token")


def firestore_token():
    request = urllib.request.Request(METADATA, headers={"Metadata-Flavor": "Google"})
    with urllib.request.urlopen(request, timeout=3) as response:
        if response.headers.get("Metadata-Flavor") != "Google":
            raise ValueError("Untrusted metadata response")
        response_bytes = response.read(16_385)
    if len(response_bytes) > 16_384:
        raise ValueError("Token response too large")
    token = json.loads(response_bytes)
    value = token.get("access_token")
    if (not isinstance(value, str) or not re.fullmatch(r"\S{1,8192}", value)
            or token.get("token_type", "").lower() != "bearer"
            or type(token.get("expires_in")) is not int
            or not 1 <= token["expires_in"] <= 3600):
        raise ValueError("Invalid token response")
    return {"access_token": value}


def scan_jpeg(data, socket_path):
    if not socket_path:
        return "UNKNOWN"
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as scanner:
            scanner.settimeout(3)
            scanner.connect(socket_path)
            scanner.sendall(b"zINSTREAM\0" + struct.pack(">I", len(data)) + data + b"\0" * 4)
            response = bytearray()
            while b"\0" not in response and len(response) <= 512:
                chunk = scanner.recv(128)
                if not chunk:
                    return "UNKNOWN"
                response.extend(chunk)
    except OSError:
        return "UNKNOWN"
    if response == b"stream: OK\0":
        return "CLEAN"
    if len(response) <= 512 and response.endswith(b" FOUND\0"):
        return "REJECTED"
    return "UNKNOWN"


def normalize_jpeg(data):
    from PIL import Image, ImageOps

    if not 4 <= len(data) <= MAX_BYTES:
        raise ValueError("Invalid JPEG size")
    with Image.open(io.BytesIO(data), formats=["JPEG"]) as source:
        width, height = source.size
        if (not 1 <= width <= MAX_SIDE or not 1 <= height <= MAX_SIDE
                or width * height > MAX_PIXELS or source.info.get("progressive")):
            raise ValueError("Invalid JPEG dimensions or encoding")
        source.load()
        with ImageOps.exif_transpose(source) as oriented, oriented.convert("RGB") as rgb:
            with Image.frombytes("RGB", rgb.size, rgb.tobytes()) as clean:
                for quality in (82, 70, 58, 46):
                    buffer = io.BytesIO()
                    clean.save(buffer, format="JPEG", quality=quality, progressive=False)
                    if buffer.tell() <= MAX_BYTES:
                        return buffer.getvalue()
    raise ValueError("Prepared receipt is too large")


def make_handler(mode, socket_path=None):
    if mode not in {"broker", "processor"}:
        raise ValueError("Invalid service mode")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def respond(self, status, body=b"", mime="application/json"):
            self.send_response(status)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            self.connection.settimeout(5)
            try:
                if mode == "broker" and self.path == "/firestore-token":
                    if self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length", "0") != "0":
                        self.respond(400)
                        return
                    self.respond(200, json.dumps(firestore_token()).encode())
                elif mode == "processor" and self.path in {"/scan", "/decode"}:
                    length = self.headers.get("Content-Length", "")
                    if (self.headers.get("Transfer-Encoding") or self.headers.get("Content-Type") != "image/jpeg"
                            or not re.fullmatch(r"[0-9]{1,6}", length) or not 4 <= int(length) <= MAX_BYTES):
                        self.respond(400)
                        return
                    body = self.rfile.read(int(length))
                    if len(body) != int(length):
                        self.respond(400)
                    elif self.path == "/scan":
                        self.respond(200, json.dumps({"verdict": scan_jpeg(body, socket_path)}).encode())
                    else:
                        self.respond(200, normalize_jpeg(body), "image/jpeg")
                else:
                    self.respond(404)
            except (OSError, ValueError, TypeError, AttributeError):
                self.respond(503)

    return Handler


if __name__ == "__main__":
    handler = make_handler(os.environ["SERVICE_MODE"], os.getenv("CLAMD_SOCKET"))
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), handler).serve_forever()
