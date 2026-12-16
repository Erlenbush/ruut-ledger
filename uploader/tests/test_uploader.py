"""Uploader tests. Run: python3 -m unittest discover -s uploader/tests"""

from __future__ import annotations

import hashlib
import http.server
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import uploader  # noqa: E402
from lua_sv import LuaParseError, loads  # noqa: E402

FIXTURE = HERE / "fixtures" / "RuutLedger.lua"
EXPECTED = HERE / "fixtures" / "ingest-payload.json"


class LuaParserTest(unittest.TestCase):
    def test_addon_fixture(self) -> None:
        sv = loads(FIXTURE.read_text("utf-8"))
        c = sv["RuutLedgerDB"]["characters"]["Player-4372-0ABCDEF0"]
        self.assertEqual(c["bags"], {10041: 1, 2447: 8})
        self.assertEqual(c["moneyLog"][-1], [1800000120, 100600])
        self.assertEqual(c["name"], "Ruut")
        self.assertEqual(sv["RuutLedgerDB"]["schema"], 1)

    def test_values(self) -> None:
        sv = loads(
            'A = { 1, 2, 3, }\n'
            "B = { [\"x\"] = -1.5e2, ['y'] = 0x1F, z = true, [5] = nil }\n"
            'C = "esc \\"q\\" \\\\ \\n \\065" -- trailing comment\n'
            "D = {} --[[ block\ncomment ]]\nE = false"
        )
        self.assertEqual(sv["A"], [1, 2, 3])
        self.assertEqual(sv["B"], {"x": -150.0, "y": 31, "z": True, 5: None})
        self.assertEqual(sv["C"], 'esc "q" \\ \n A')
        self.assertEqual(sv["D"], {})
        self.assertIs(sv["E"], False)

    def test_sparse_int_keys_stay_dict(self) -> None:
        self.assertEqual(loads("X = { [2] = 1, [5] = 2 }")["X"], {2: 1, 5: 2})

    def test_unicode_names(self) -> None:
        self.assertEqual(loads('X = { ["name"] = "Rüüt" }')["X"]["name"], "Rüüt")

    def test_errors(self) -> None:
        for bad in ("X = {", 'X = "open', 'X = "trailing\\', "X = @", "= 1", "X = { 1, ", "X ="):
            with self.assertRaises(LuaParseError, msg=bad):
                loads(bad)


class PayloadTest(unittest.TestCase):
    def test_payload_matches_contract_fixture(self) -> None:
        payload = uploader.build_payload(loads(FIXTURE.read_text("utf-8")))
        self.assertEqual(payload, json.loads(EXPECTED.read_text("utf-8")))

    def test_skips_characters_without_money(self) -> None:
        p = uploader.build_payload({"RuutLedgerDB": {"schema": 1, "characters": {"g": {"name": "x"}}}})
        self.assertEqual(p["characters"], [])

    def test_encoding_is_deterministic(self) -> None:
        a = uploader.encode({"b": 1, "a": [2, 1]})
        self.assertEqual(a, b'{"a":[2,1],"b":1}')


class _Handler(http.server.BaseHTTPRequestHandler):
    received: list[tuple[object, bytes]] = []
    reply: tuple[str, bytes] = ("application/json", b'{"ok":true}')
    code = 200

    def do_POST(self) -> None:  # noqa: N802
        body = self.rfile.read(int(self.headers["Content-Length"]))
        _Handler.received.append((self.headers, body))  # email.message: case-insensitive get
        self.send_response(_Handler.code)
        self.send_header("Content-Type", _Handler.reply[0])
        self.end_headers()
        self.wfile.write(_Handler.reply[1])

    def log_message(self, *a: object) -> None:
        pass


class UploadTest(unittest.TestCase):
    def setUp(self) -> None:
        self.server = http.server.HTTPServer(("127.0.0.1", 0), _Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.tmp = tempfile.TemporaryDirectory()
        _Handler.received.clear()
        _Handler.reply = ("application/json", b'{"ok":true}')
        _Handler.code = 200
        self.cfg = {
            "site_url": f"http://127.0.0.1:{self.server.server_port}",
            "client_id": "id.access",
            "client_secret": "secret",
            "saved_variables": str(FIXTURE),
        }

    def tearDown(self) -> None:
        self.server.shutdown()
        self.tmp.cleanup()

    def test_upload_then_unchanged(self) -> None:
        state = uploader.State(Path(self.tmp.name) / "state.json")
        self.assertEqual(uploader.upload_once(self.cfg, state), "uploaded")
        headers, body = _Handler.received[0]
        self.assertEqual(headers.get("CF-Access-Client-Id"), "id.access")  # type: ignore[attr-defined]
        self.assertEqual(headers.get("CF-Access-Client-Secret"), "secret")  # type: ignore[attr-defined]
        self.assertEqual(json.loads(body)["characters"][0]["name"], "Ruut")
        # Same content again: nothing sent, also after a restart.
        self.assertEqual(uploader.upload_once(self.cfg, state), "unchanged")
        state2 = uploader.State(Path(self.tmp.name) / "state.json")
        self.assertEqual(state2.last, hashlib.sha256(body).hexdigest())
        self.assertEqual(uploader.upload_once(self.cfg, state2), "unchanged")
        self.assertEqual(len(_Handler.received), 1)

    def test_access_login_page_is_an_error(self) -> None:
        _Handler.reply = ("text/html", b"<html>Sign in</html>")
        state = uploader.State(Path(self.tmp.name) / "state.json")
        with self.assertRaises(RuntimeError):
            uploader.upload_once(self.cfg, state)
        self.assertIsNone(state.last)

    def test_unmatched_character_is_resent(self) -> None:
        _Handler.reply = ("application/json", b'{"ok":true,"duplicate":false,"unmatched":["Ruut"]}')
        state = uploader.State(Path(self.tmp.name) / "state.json")
        self.assertEqual(uploader.upload_once(self.cfg, state), "unmatched")
        self.assertIsNone(state.last)
        self.assertEqual(uploader.upload_once(self.cfg, state), "unmatched")
        self.assertEqual(len(_Handler.received), 2)

    def test_rejected_upload_raises_permanent_error(self) -> None:
        _Handler.code = 400
        _Handler.reply = ("application/json", b'{"error":"invalid payload: money"}')
        state = uploader.State(Path(self.tmp.name) / "state.json")
        with self.assertRaisesRegex(uploader.UploadRejected, "money"):
            uploader.upload_once(self.cfg, state)
        self.assertIsNone(state.last)

    def test_config_requires_https(self) -> None:
        ini = Path(self.tmp.name) / "c.ini"
        ini.write_text("[ruut-ledger]\nsite_url = http://ledger.example.com\nclient_id = a\nclient_secret = b\nsaved_variables = x\n", "utf-8")
        with self.assertRaisesRegex(SystemExit, "https"):
            uploader.load_config(ini)
        ini.write_text(ini.read_text("utf-8").replace("http://", "https://"), "utf-8")
        self.assertEqual(uploader.load_config(ini)["site_url"], "https://ledger.example.com")

    def test_missing_file(self) -> None:
        cfg = {**self.cfg, "saved_variables": str(Path(self.tmp.name) / "nope" / "*.lua")}
        self.assertEqual(uploader.upload_once(cfg, uploader.State(Path(self.tmp.name) / "s.json")), "missing")


if __name__ == "__main__":
    unittest.main()
