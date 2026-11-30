"""Daily / monthly analytics from the local database."""

from __future__ import annotations

import json
import time
from collections import defaultdict
from datetime import datetime


def _day(ts: float) -> str:
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d")


def history(engine, days: int = 30) -> dict:
    db, inv = engine.db, engine.inv
    since = time.time() - days * 86400
    daily: dict[str, dict] = defaultdict(lambda: {"rx_bytes": 0, "tx_bytes": 0, "_lat": [], "_loss": [], "_up": 0.0, "_tot": 0.0,
                                                   "devices": set(), "new_devices": 0, "security_events": 0})
    for r in db.all("SELECT * FROM samples WHERE ts>=? ORDER BY ts", (since,)):
        d = daily[_day(r["ts"])]
        d["rx_bytes"] += r["rx_bytes"] or 0
        d["tx_bytes"] += r["tx_bytes"] or 0
        if r["latency_ms"] is not None:
            d["_lat"].append(r["latency_ms"])
        if r["loss_pct"] is not None:
            d["_loss"].append(r["loss_pct"])
        d["_up"] += r["up_s"] or 0
        d["_tot"] += r["total_s"] or 0
    events = db.all("SELECT ts, device_id, kind FROM device_events WHERE ts>=? ORDER BY ts DESC", (since,))
    for e in events:
        d = daily[_day(e["ts"])]
        d["devices"].add(e["device_id"])
        if e["kind"] == "new":
            d["new_devices"] += 1
    sec = db.all("SELECT ts, severity, title, device_id, kind FROM security_events WHERE ts>=? ORDER BY ts DESC", (since,))
    for s in sec:
        if s["kind"] == "new":
            daily[_day(s["ts"])]["security_events"] += 1
    # devices online on a day without an event (still connected) count too
    for dev in inv.snapshot():
        if dev.get("last_seen", 0) >= since:
            for k in list(daily):
                if _day(dev["first_seen"]) <= k <= _day(dev["last_seen"]):
                    daily[k]["devices"].add(dev["id"])

    def fin(d):
        avg = lambda xs: round(sum(xs) / len(xs), 2) if xs else None
        return {"rx_bytes": d["rx_bytes"], "tx_bytes": d["tx_bytes"], "avg_latency_ms": avg(d["_lat"]), "avg_loss_pct": avg(d["_loss"]),
                "availability_pct": round(100 * d["_up"] / d["_tot"], 2) if d["_tot"] else None,
                "monitored_hours": round(d["_tot"] / 3600, 1), "devices_seen": len(d["devices"]),
                "new_devices": d["new_devices"], "security_events": d["security_events"]}

    daily_list = [{"date": k, **fin(v)} for k, v in sorted(daily.items())]
    monthly: dict[str, dict] = defaultdict(lambda: {"rx_bytes": 0, "tx_bytes": 0, "_lat": [], "_loss": [], "_up": 0.0, "_tot": 0.0,
                                                     "devices": set(), "new_devices": 0, "security_events": 0})
    for k, v in daily.items():
        m = monthly[k[:7]]
        for f in ("rx_bytes", "tx_bytes", "new_devices", "security_events", "_up", "_tot"):
            m[f] += v[f]
        m["_lat"] += v["_lat"]
        m["_loss"] += v["_loss"]
        m["devices"] |= v["devices"]
    monthly_list = [{"month": k, **fin(v)} for k, v in sorted(monthly.items())]
    outages = [{"start": r["start"], "end": r["end"], "seconds": (r["end"] or time.time()) - r["start"]}
               for r in db.all("SELECT start, end FROM outages WHERE start>=? ORDER BY start DESC", (since,))]
    tot = sum(v["_tot"] for v in daily.values())
    up = sum(v["_up"] for v in daily.values())
    name = lambda i: inv.display_name(inv.get(i)) if inv.get(i) else i
    return {
        "days": days, "daily": daily_list, "monthly": monthly_list,
        "availability": {"pct": round(100 * up / tot, 3) if tot else None, "monitored_hours": round(tot / 3600, 1), "outages": outages},
        "speedtests": [json.loads(r["data"]) for r in db.all("SELECT data FROM speedtests WHERE ts>=? ORDER BY ts", (since,))],
        "device_events": [{"ts": e["ts"], "device_id": e["device_id"], "device_name": name(e["device_id"]), "kind": e["kind"]} for e in events[:500]],
        "security_events": [dict(s) for s in sec[:500]],
        "new_devices": [{"ts": e["ts"], "device_id": e["device_id"], "device_name": name(e["device_id"]),
                         "vendor": ((inv.get(e["device_id"]) or {}).get("vendor") or {}).get("value")} for e in events if e["kind"] == "new"],
    }
