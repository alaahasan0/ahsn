"""User settings and consent, persisted in the local database."""

from __future__ import annotations

import json
from typing import Any

DEFAULTS: dict[str, Any] = {
    # Consent. Active scanning is off until you switch it on.
    "consent_active_scan": False,
    "consent_external_lookups": True,
    "consent_oui_download": False,
    # Your ISP plan, used to judge whether speed-test results are good.
    "plan_download_mbps": None,
    "plan_upload_mbps": None,
    # Monitoring cadence.
    "monitor_interval_s": 1,
    "quality_interval_s": 5,
    "discovery_interval_s": 120,
    "retention_days": 365,
    "ping_target": "1.1.1.1",
    # Optional DNS logging forwarder (devices must be pointed at it).
    "dns_logger_enabled": False,
    "dns_logger_port": 5353,
    "dns_upstream": None,
    # Agents and LAN access.
    "agent_pairing_enabled": True,
    "bind_lan": False,
}

BOUNDS = {
    "monitor_interval_s": (1, 60),
    "quality_interval_s": (2, 300),
    "discovery_interval_s": (30, 3600),
    "retention_days": (1, 3650),
    "dns_logger_port": (53, 65535),
    "plan_download_mbps": (1, 100000),
    "plan_upload_mbps": (1, 100000),
}


class Settings:
    def __init__(self, db):
        self.db = db

    def all(self) -> dict:
        out = dict(DEFAULTS)
        for row in self.db.all("SELECT key, value FROM settings"):
            if row["key"] in DEFAULTS:
                out[row["key"]] = json.loads(row["value"])
        return out

    def get(self, key: str) -> Any:
        return self.db.get_setting(key, DEFAULTS.get(key))

    def update(self, patch: dict) -> dict:
        for k, v in patch.items():
            if k not in DEFAULTS:
                raise ValueError(f"Unknown setting: {k}")
            default = DEFAULTS[k]
            if v is not None:
                if isinstance(default, bool):
                    if not isinstance(v, bool):
                        raise ValueError(f"{k} must be true or false")
                elif k in BOUNDS:
                    try:
                        v = float(v) if k.startswith("plan_") else int(v)
                    except (TypeError, ValueError):
                        raise ValueError(f"{k} must be a number")
                    lo, hi = BOUNDS[k]
                    if not lo <= v <= hi:
                        raise ValueError(f"{k} must be between {lo} and {hi}")
                elif isinstance(default, str) or default is None:
                    v = str(v).strip()[:255] or None
            elif not (default is None):
                raise ValueError(f"{k} cannot be empty")
            self.db.set_setting(k, v)
        return self.all()
