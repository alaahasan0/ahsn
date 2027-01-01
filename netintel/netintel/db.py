"""Local SQLite storage. The database lives in ~/.netintel (or $NETINTEL_HOME)."""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Iterable

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, mac TEXT, ip TEXT, data TEXT NOT NULL,
  first_seen REAL NOT NULL, last_seen REAL NOT NULL, online INTEGER NOT NULL DEFAULT 0,
  label TEXT, known INTEGER NOT NULL DEFAULT 0, category_override TEXT
);
CREATE TABLE IF NOT EXISTS device_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, device_id TEXT NOT NULL,
  kind TEXT NOT NULL, detail TEXT
);
CREATE INDEX IF NOT EXISTS ix_device_events_ts ON device_events(ts);
CREATE INDEX IF NOT EXISTS ix_device_events_dev ON device_events(device_id, ts);
CREATE TABLE IF NOT EXISTS samples (
  ts INTEGER PRIMARY KEY, iface TEXT, rx_bytes INTEGER, tx_bytes INTEGER,
  peak_rx_bps REAL, peak_tx_bps REAL, latency_ms REAL, jitter_ms REAL,
  loss_pct REAL, dns_ms REAL, up_s REAL, total_s REAL
);
CREATE TABLE IF NOT EXISTS speedtests (id TEXT PRIMARY KEY, ts REAL NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lan_tests (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY, data TEXT NOT NULL, first_seen REAL NOT NULL, last_seen REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', resolved_ts REAL
);
CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, severity TEXT, title TEXT,
  device_id TEXT, finding_id TEXT, kind TEXT
);
CREATE TABLE IF NOT EXISTS dns_queries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, client_ip TEXT, device_id TEXT,
  qname TEXT, qtype TEXT, rcode TEXT
);
CREATE INDEX IF NOT EXISTS ix_dns_ts ON dns_queries(ts);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, device_id TEXT, hostname TEXT, os TEXT,
  created REAL NOT NULL, last_report REAL, report TEXT
);
CREATE TABLE IF NOT EXISTS outages (id INTEGER PRIMARY KEY AUTOINCREMENT, start REAL NOT NULL, end REAL);
"""


def data_dir() -> Path:
    base = os.environ.get("NETINTEL_HOME") or os.path.join(Path.home(), ".netintel")
    p = Path(base)
    p.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(p, 0o700)
    except OSError:
        pass
    return p


class DB:
    def __init__(self, path: str | os.PathLike | None = None):
        self.path = str(path or data_dir() / "netintel.db")
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.executescript(SCHEMA)
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass

    def execute(self, sql: str, params: Iterable[Any] = ()) -> sqlite3.Cursor:
        with self._lock:
            return self._conn.execute(sql, tuple(params))

    def executemany(self, sql: str, rows: Iterable[Iterable[Any]]) -> None:
        with self._lock:
            self._conn.execute("BEGIN")
            try:
                self._conn.executemany(sql, rows)
                self._conn.execute("COMMIT")
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def all(self, sql: str, params: Iterable[Any] = ()) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, tuple(params)).fetchall()]

    def one(self, sql: str, params: Iterable[Any] = ()) -> dict | None:
        with self._lock:
            r = self._conn.execute(sql, tuple(params)).fetchone()
            return dict(r) if r else None

    # --- settings -------------------------------------------------------
    def get_setting(self, key: str, default: Any = None) -> Any:
        row = self.one("SELECT value FROM settings WHERE key=?", (key,))
        return json.loads(row["value"]) if row else default

    def set_setting(self, key: str, value: Any) -> None:
        self.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                     (key, json.dumps(value)))

    def prune(self, retention_days: int) -> None:
        cutoff = time.time() - retention_days * 86400
        for table in ("device_events", "samples", "speedtests", "lan_tests", "security_events", "dns_queries", "outages"):
            col = "start" if table == "outages" else "ts"
            self.execute(f"DELETE FROM {table} WHERE {col} < ?", (cutoff,))
