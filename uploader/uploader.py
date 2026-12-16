#!/usr/bin/env python3
"""Ruut Ledger uploader: watches the RuutLedger SavedVariables file and posts
it to the site's /api/ingest behind Cloudflare Access (service token).

Stdlib only. Config comes from environment variables or a config file
(default: %APPDATA%\\RuutLedger\\config.ini on Windows, ~/.config/ruut-ledger/config.ini
elsewhere). Never put the service token in the repo.

    [ruut-ledger]
    site_url = https://ledger.example.com
    client_id = <CF-Access-Client-Id>
    client_secret = <CF-Access-Client-Secret>
    saved_variables = C:\\Program Files (x86)\\World of Warcraft\\_forever_\\WTF\\Account\\*\\SavedVariables\\RuutLedger.lua

Usage: uploader.py [--once] [--dry-run] [--config PATH]
"""

from __future__ import annotations

import argparse
import configparser
import glob
import hashlib
import json
import logging
import logging.handlers
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lua_sv import LuaParseError, loads  # noqa: E402

VERSION = "0.1.0"
POLL_SECONDS = 15
SETTLE_SECONDS = 2  # wait for WoW to finish writing the file
UNMATCHED_RETRY_SECONDS = 3600  # the site polls characters hourly
MAX_BODY = 1_000_000  # the Worker rejects bodies over 1 MB

log = logging.getLogger("ruut-ledger")


def default_config_path() -> Path:
    if os.name == "nt":
        return Path(os.environ.get("APPDATA", Path.home())) / "RuutLedger" / "config.ini"
    return Path.home() / ".config" / "ruut-ledger" / "config.ini"


def load_config(path: Path) -> dict[str, str]:
    cfg: dict[str, str] = {}
    if path.exists():
        cp = configparser.ConfigParser(interpolation=None)
        cp.read(path, encoding="utf-8")
        if cp.has_section("ruut-ledger"):
            cfg.update(cp["ruut-ledger"])
    for key in ("site_url", "client_id", "client_secret", "saved_variables"):
        env = os.environ.get(f"RUUT_LEDGER_{key.upper()}")
        if env:
            cfg[key] = env
    missing = [k for k in ("site_url", "client_id", "client_secret", "saved_variables") if not cfg.get(k)]
    if missing:
        raise SystemExit(f"missing config: {', '.join(missing)} (set them in {path} or RUUT_LEDGER_* env vars)")
    cfg["site_url"] = cfg["site_url"].rstrip("/")
    host = urllib.parse.urlsplit(cfg["site_url"]).hostname or ""
    if not cfg["site_url"].startswith("https://") and host not in ("localhost", "127.0.0.1"):
        raise SystemExit("site_url must be https:// (the service token would be sent in clear text)")
    return cfg


def _pairs(d: Any) -> list[list[int]]:
    """{itemId: count} (dict, or list when ids happen to be 1..n) -> sorted [[id, count]]."""
    if isinstance(d, list):
        d = {i + 1: v for i, v in enumerate(d)}
    if not isinstance(d, dict):
        return []
    return sorted([[int(k), int(v)] for k, v in d.items() if int(v) > 0])


def build_payload(sv: dict[str, Any]) -> dict[str, Any]:
    db = sv.get("RuutLedgerDB")
    if not isinstance(db, dict):
        raise ValueError("RuutLedgerDB not found in SavedVariables")
    chars = []
    for guid, c in sorted((db.get("characters") or {}).items()):
        if not isinstance(c, dict) or "money" not in c:
            continue
        chars.append(
            {
                "guid": str(guid),
                "name": str(c.get("name", "")),
                "level": c.get("level"),
                "class": c.get("class"),
                "faction": c.get("faction"),
                "money": int(c["money"]),
                "moneyTs": int(c.get("moneyTs", 0)),
                "moneyLog": [[int(ts), int(v)] for ts, v in (c.get("moneyLog") or [])],
                "bags": _pairs(c.get("bags")) if c.get("bags") is not None else None,
                "bagsTs": c.get("bagsTs"),
                "bank": _pairs(c.get("bank")) if c.get("bank") is not None else None,
                "bankTs": c.get("bankTs"),
            }
        )
    return {"schema": 1, "addonSchema": db.get("schema"), "uploader": VERSION, "characters": chars}


def encode(payload: dict[str, Any]) -> bytes:
    """Deterministic JSON: the Worker dedupes on the SHA-256 of these bytes."""
    return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")


def post(cfg: dict[str, str], body: bytes, timeout: float = 30) -> dict[str, Any]:
    req = urllib.request.Request(
        f"{cfg['site_url']}/api/ingest",
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "CF-Access-Client-Id": cfg["client_id"],
            "CF-Access-Client-Secret": cfg["client_secret"],
            "User-Agent": f"ruut-ledger-uploader/{VERSION}",
        },
    )
    try:
        res_cm = urllib.request.urlopen(req, timeout=timeout)  # noqa: S310 (https URL from local config)
    except urllib.error.HTTPError as e:
        detail = e.read(2000).decode("utf-8", "replace")
        if e.code in (400, 413, 415):
            raise UploadRejected(f"server rejected the upload ({e.code}): {detail}") from e
        raise
    with res_cm as res:
        ctype = res.headers.get("Content-Type", "")
        text = res.read().decode("utf-8", "replace")
        if "application/json" not in ctype:
            # An HTML page here usually means Access answered with a login page: bad service token or policy.
            raise RuntimeError(f"unexpected {ctype or 'response'} from server (Access service token/policy?)")
        return json.loads(text)


class UploadRejected(Exception):
    """The server refused this content (HTTP 400/413/415). Resending the same bytes will not help."""


class State:
    """Remembers the hash of the last accepted upload, so restarts don't resend."""

    def __init__(self, path: Path) -> None:
        self.path = path
        try:
            self.last = json.loads(path.read_text("utf-8")).get("last_hash")
        except (OSError, ValueError):
            self.last = None

    def save(self, h: str) -> None:
        self.last = h
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps({"last_hash": h, "at": int(time.time())}), "utf-8")


def find_files(pattern: str) -> list[Path]:
    return sorted(Path(p) for p in glob.glob(pattern))


def upload_once(cfg: dict[str, str], state: State, dry_run: bool = False) -> str:
    """Parse, build and send every matching SavedVariables file. Returns a status word."""
    files = find_files(cfg["saved_variables"])
    if not files:
        log.warning("no SavedVariables file matches %s (log out or /reload once with the addon enabled)", cfg["saved_variables"])
        return "missing"
    merged: dict[str, Any] = {"schema": 1, "addonSchema": None, "uploader": VERSION, "characters": []}
    for f in files:
        try:
            p = build_payload(loads(f.read_text("utf-8", errors="replace")))
        except (LuaParseError, ValueError) as e:
            log.error("could not parse %s: %s", f, e)
            return "parse-error"
        merged["addonSchema"] = p["addonSchema"]
        merged["characters"].extend(p["characters"])
    body = encode(merged)
    digest = hashlib.sha256(body).hexdigest()
    if len(body) > MAX_BODY:
        log.error("payload is %d bytes, over the 1 MB limit", len(body))
        return "too-large"
    if digest == state.last:
        return "unchanged"
    if dry_run:
        sys.stdout.write(body.decode() + "\n")
        return "dry-run"
    res = post(cfg, body)
    log.info("uploaded %d character(s): %s", len(merged["characters"]), res)
    if res.get("unmatched"):
        # The site has not polled these characters yet. Keep the hash unsaved so the next run resends.
        log.warning("site does not know character(s) %s yet; will resend", ", ".join(res["unmatched"]))
        return "unmatched"
    state.save(digest)
    return "duplicate" if res.get("duplicate") else "uploaded"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--config", type=Path, default=default_config_path())
    ap.add_argument("--once", action="store_true", help="upload once and exit")
    ap.add_argument("--dry-run", action="store_true", help="print the payload instead of sending it")
    args = ap.parse_args(argv)

    cfg_dir = args.config.parent
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        handlers=[logging.StreamHandler()] + ([logging.handlers.RotatingFileHandler(cfg_dir / "uploader.log", maxBytes=1_000_000, backupCount=2, encoding="utf-8")] if cfg_dir.exists() else []),
    )
    cfg = load_config(args.config)
    state = State(cfg_dir / "state.json")

    if args.once or args.dry_run:
        try:
            status = upload_once(cfg, state, args.dry_run)
        except (UploadRejected, urllib.error.URLError, RuntimeError, OSError, TimeoutError) as e:
            log.error("upload failed: %s", e)
            return 1
        log.info("status: %s", status)
        return 0 if status in ("uploaded", "unchanged", "duplicate", "dry-run") else 1

    log.info("watching %s", cfg["saved_variables"])
    last_seen: tuple[float, ...] = ()
    retry_at = 0.0  # resend unchanged content at this time (characters the site did not know yet)
    backoff = POLL_SECONDS
    while True:
        files = find_files(cfg["saved_variables"])
        mtimes = tuple(f.stat().st_mtime for f in files)
        due = mtimes != last_seen or (retry_at and time.time() >= retry_at)
        if mtimes and due and time.time() - max(mtimes) >= SETTLE_SECONDS:
            try:
                status = upload_once(cfg, state)
                last_seen = mtimes
                retry_at = time.time() + UNMATCHED_RETRY_SECONDS if status == "unmatched" else 0.0
                backoff = POLL_SECONDS
            except UploadRejected as e:
                log.error("%s", e)
                last_seen = mtimes  # wait for the file to change
            except (urllib.error.URLError, RuntimeError, OSError, TimeoutError) as e:
                log.warning("upload failed (%s); retrying in %ds", e, backoff)
                time.sleep(backoff)
                backoff = min(backoff * 2, 900)
                continue
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    raise SystemExit(main())
