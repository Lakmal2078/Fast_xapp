import io
import json
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from base64 import b64decode
from unittest.mock import patch

from PIL import Image
from receipt_service import firestore_token, make_handler, normalize_jpeg, scan_jpeg, verify_broker_invoker


class ReceiptServiceTest(unittest.TestCase):
    def test_synthetic_device_jpeg_is_decoded_and_reencoded(self):
        fixture = Path(__file__).resolve().parents[1] / "tests/fixtures/synthetic-red.b64"
        source = b64decode(fixture.read_bytes())
        result = normalize_jpeg(source)
        self.assertNotEqual(source, result)
        with Image.open(io.BytesIO(result)) as image:
            image.load()
            self.assertEqual(image.mode, "RGB")
            self.assertFalse(image.getexif())

    def test_invalid_jpeg_is_rejected(self):
        with self.assertRaises(OSError):
            normalize_jpeg(b"not a jpeg")

    def test_broker_denies_requests_before_reading_metadata(self):
        audience = "https://synthetic-broker.run.app"
        invoker = "synthetic-invoker@demo-project.iam.gserviceaccount.com"
        with self.assertRaises(ValueError):
            make_handler("broker")
        handler = make_handler("broker", broker_audience=audience, broker_invoker_email=invoker)
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                def call(authorization=None):
                    connection = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                    try:
                        headers = {"Authorization": authorization} if authorization else {}
                        connection.request("POST", "/firestore-token", headers=headers)
                        with connection.getresponse() as response:
                            return response.status, response.read()
                    finally:
                        connection.close()

                with (patch("receipt_service.verify_broker_invoker", return_value=False) as verify,
                      patch("receipt_service.firestore_token", return_value={"access_token": "synthetic"}) as token):
                    self.assertEqual(call()[0], 401)
                    self.assertEqual(call("Bearer malformed")[0], 401)
                    verify.assert_not_called()
                    self.assertEqual(call("Bearer header.payload.signature")[0], 401)
                    verify.assert_called_once_with("header.payload.signature", audience, invoker)
                    token.assert_not_called()
                    verify.return_value = True
                    status, body = call("Bearer header.payload.signature")
                    self.assertEqual(status, 200)
                    self.assertEqual(json.loads(body), {"access_token": "synthetic"})
                    token.assert_called_once_with()
            finally:
                server.shutdown()
                thread.join()

    def test_broker_requires_verified_invoker_email(self):
        audience = "https://synthetic-broker.run.app"
        invoker = "synthetic-invoker@demo-project.iam.gserviceaccount.com"
        with patch("google.oauth2.id_token.verify_oauth2_token") as verify:
            for claims, allowed in (
                ({"email": invoker, "email_verified": True}, True),
                ({"email": invoker, "email_verified": False}, False),
                ({"email": "another@example.invalid", "email_verified": True}, False),
            ):
                verify.return_value = claims
                self.assertEqual(verify_broker_invoker("synthetic", audience, invoker), allowed)
            self.assertEqual(verify.call_args.args[2], audience)
            verify.side_effect = ValueError("invalid signature or claims")
            self.assertFalse(verify_broker_invoker("synthetic", audience, invoker))

    def test_broker_validates_metadata_and_token_lifetime(self):
        with patch("receipt_service.urllib.request.urlopen") as urlopen:
            response = urlopen.return_value.__enter__.return_value
            response.headers = {"Metadata-Flavor": "Google"}
            token = {"access_token": "synthetic", "token_type": "Bearer", "expires_in": 120}
            response.read.return_value = json.dumps(token).encode()
            self.assertEqual(firestore_token(), {"access_token": "synthetic"})
            token["expires_in"] = 3601
            response.read.return_value = json.dumps(token).encode()
            with self.assertRaises(ValueError):
                firestore_token()

    def test_scanner_replies_fail_closed(self):
        self.assertEqual(scan_jpeg(b"test", None), "UNKNOWN")
        with patch("receipt_service.socket.socket") as factory:
            scanner = factory.return_value.__enter__.return_value
            for reply, expected in (
                (b"stream: OK\0", "CLEAN"),
                (b"stream: Synthetic FOUND\0", "REJECTED"),
                (b"stream: ERROR\0", "UNKNOWN"),
            ):
                scanner.recv.return_value = reply
                self.assertEqual(scan_jpeg(b"test", "/test.sock"), expected)
            scanner.connect.side_effect = OSError
            self.assertEqual(scan_jpeg(b"test", "/test.sock"), "UNKNOWN")
