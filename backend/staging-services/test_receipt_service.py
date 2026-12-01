import io
import json
import unittest
from pathlib import Path
from base64 import b64decode
from unittest.mock import patch

from PIL import Image
from receipt_service import firestore_token, normalize_jpeg, scan_jpeg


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
