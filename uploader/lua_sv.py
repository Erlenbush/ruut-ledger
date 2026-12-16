"""Parser for WoW SavedVariables files (the Lua subset the client writes).

Handles: top-level `Name = value` assignments; tables with `[key] = value`
and positional entries; double/single-quoted strings with Lua escapes;
integers, floats, negative and hex numbers; true/false/nil; `--` line
comments. Tables whose keys are exactly 1..n become lists.
Stdlib only, so the uploader has no third-party dependencies.
"""

from __future__ import annotations

import re
from typing import Any

_NUM = re.compile(r"-?(0[xX][0-9a-fA-F]+|(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)")
_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "a": "\a", "b": "\b", "f": "\f", "v": "\v", "\\": "\\", '"': '"', "'": "'", "\n": "\n"}


class LuaParseError(ValueError):
    pass


class _Parser:
    def __init__(self, text: str) -> None:
        self.s = text
        self.i = 0

    def error(self, msg: str) -> LuaParseError:
        line = self.s.count("\n", 0, self.i) + 1
        return LuaParseError(f"{msg} at line {line}")

    def skip(self) -> None:
        s, n = self.s, len(self.s)
        while self.i < n:
            c = s[self.i]
            if c in " \t\r\n;":
                self.i += 1
            elif s.startswith("--", self.i):
                if s.startswith("--[[", self.i):
                    end = s.find("]]", self.i)
                    self.i = n if end < 0 else end + 2
                else:
                    end = s.find("\n", self.i)
                    self.i = n if end < 0 else end + 1
            else:
                break

    def peek(self) -> str:
        self.skip()
        return self.s[self.i] if self.i < len(self.s) else ""

    def expect(self, ch: str) -> None:
        if self.peek() != ch:  # peek() is "" at end of input
            raise self.error(f"expected {ch!r}")
        self.i += 1

    def value(self) -> Any:
        c = self.peek()
        if not c:
            raise self.error("unexpected end of input")
        if c == "{":
            return self.table()
        if c in "\"'":
            return self.string()
        m = _NUM.match(self.s, self.i)
        if m:
            self.i = m.end()
            t = m.group(0)
            if "x" in t.lower():
                return int(t, 16)
            return float(t) if any(ch in t for ch in ".eE") else int(t)
        m = _NAME.match(self.s, self.i)
        if m and m.group(0) in ("true", "false", "nil"):
            self.i = m.end()
            return {"true": True, "false": False, "nil": None}[m.group(0)]
        raise self.error(f"unexpected {c!r}")

    def string(self) -> str:
        q = self.s[self.i]
        self.i += 1
        out: list[str] = []
        s = self.s
        while True:
            if self.i >= len(s):
                raise self.error("unterminated string")
            c = s[self.i]
            if c == q:
                self.i += 1
                return "".join(out)
            if c == "\\":
                if self.i + 1 >= len(s):
                    raise self.error("unterminated string")
                nxt = s[self.i + 1]
                if nxt.isdigit():
                    m = re.match(r"\d{1,3}", s[self.i + 1 :])
                    assert m
                    out.append(chr(int(m.group(0))))
                    self.i += 1 + len(m.group(0))
                    continue
                if nxt not in _ESCAPES:
                    raise self.error(f"bad escape \\{nxt}")
                out.append(_ESCAPES[nxt])
                self.i += 2
                continue
            out.append(c)
            self.i += 1

    def table(self) -> Any:
        self.expect("{")
        d: dict[Any, Any] = {}
        n = 0
        while True:
            c = self.peek()
            if not c:
                raise self.error("unterminated table")
            if c == "}":
                self.i += 1
                break
            if c == "[":
                self.i += 1
                key = self.value()
                self.expect("]")
                self.expect("=")
                d[key] = self.value()
            else:
                m = _NAME.match(self.s, self.i)
                after = self.s[m.end() :].lstrip() if m else ""
                if m and after.startswith("=") and not after.startswith("=="):
                    self.i = m.end()
                    self.expect("=")
                    d[m.group(0)] = self.value()
                else:
                    n += 1
                    d[n] = self.value()
            if self.peek() in (",", ";"):
                self.i += 1
        if d and all(isinstance(k, int) for k in d) and sorted(d) == list(range(1, len(d) + 1)):
            return [d[k] for k in range(1, len(d) + 1)]
        return d


def loads(text: str) -> dict[str, Any]:
    """Parse a SavedVariables file into {variable_name: value}."""
    p = _Parser(text)
    out: dict[str, Any] = {}
    while p.peek():
        m = _NAME.match(p.s, p.i)
        if not m:
            raise p.error("expected variable name")
        p.i = m.end()
        p.expect("=")
        out[m.group(0)] = p.value()
    return out
