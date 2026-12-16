"""Rewrite fixtures/ingest-payload.json from fixtures/RuutLedger.lua (run after regenerating the .lua with the addon harness)."""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import uploader  # noqa: E402
from lua_sv import loads  # noqa: E402

payload = uploader.build_payload(loads((HERE / "fixtures" / "RuutLedger.lua").read_text("utf-8")))
(HERE / "fixtures" / "ingest-payload.json").write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", "utf-8")
print("wrote fixtures/ingest-payload.json")
