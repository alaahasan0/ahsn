"""What devices are doing, at two capability levels.

A. Network-only: DNS names devices look up (needs the DNS logger), plus this
   computer's own connections (it is the one device we can see from inside).
B. Agent: processes, connections and per-app traffic reported by an agent you
   install on devices you own.
"""

from __future__ import annotations

import ipaddress
import threading
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

import psutil

from . import services
from .util import reverse_dns

NETWORK_AVAILABLE = [
    "Devices on the network, their names, vendors and advertised services (ARP, mDNS, UPnP)",
    "Open ports and service banners (port check, with your consent)",
    "Total traffic on this computer's interface",
    "This computer's own connections, processes and remote hosts",
    "DNS names looked up by every device that uses the DNS logger",
    "Router-reported clients, traffic and Wi-Fi details (with router access)",
]
NETWORK_UNAVAILABLE = [
    "Which apps are open on another device, its screen, browser tabs or local processes",
    "Contents of encrypted traffic (HTTPS, messaging, video calls), passwords or messages: never collected",
    "Per-device bandwidth, unless the router reports it or the device runs the agent",
    "DNS lookups from devices using encrypted DNS (DoH/DoT, iCloud Private Relay, VPNs)",
    "Other devices' unicast traffic: on switched/Wi-Fi networks this computer simply never receives it",
]
AGENT_PROVIDES = [
    "Running applications and processes, CPU and memory",
    "Established connections per process, with remote hosts",
    "Per-application bandwidth (macOS: nettop; Linux: nethogs if installed; Windows: not available)",
    "System information (OS, model, uptime)",
]


class Activity:
    def __init__(self, db, inventory, agents_getter):
        self.db = db
        self.inv = inventory
        self.agents_getter = agents_getter
        self._ptr: dict[str, tuple[float, str | None]] = {}
        self._lock = threading.Lock()
        self._pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="ptr")

    # --- remote names -----------------------------------------------------
    def _name_for(self, ip: str) -> str | None:
        with self._lock:
            hit = self._ptr.get(ip)
        if hit and time.time() - hit[0] < 3600:
            return hit[1]
        # Prefer a recent DNS answer is not possible (we log questions only), so use PTR in the background.
        with self._lock:
            self._ptr[ip] = (time.time(), hit[1] if hit else None)
        self._pool.submit(self._resolve, ip)
        return hit[1] if hit else None

    def _resolve(self, ip: str) -> None:
        name = reverse_dns(ip, 2.0)
        with self._lock:
            self._ptr[ip] = (time.time(), name)

    # --- this computer ----------------------------------------------------
    def host_connections(self, limit: int = 300) -> tuple[list[dict], str | None]:
        note = None
        try:
            conns = psutil.net_connections(kind="inet")
        except psutil.AccessDenied:
            conns = []
            note = "Showing only this user's processes; run NetIntel with administrator rights to see all."
            for p in psutil.process_iter(["pid"]):
                try:
                    getc = getattr(p, "net_connections", None) or p.connections
                    for c in getc(kind="inet"):
                        conns.append(psutil._common.sconn(c.fd, c.family, c.type, c.laddr, c.raddr, c.status, p.pid))
                except (psutil.AccessDenied, psutil.NoSuchProcess, psutil.ZombieProcess, AttributeError):
                    continue
        names: dict[int, str] = {}
        rows = []
        for c in conns:
            if not c.raddr:
                continue
            rip, rport = c.raddr.ip, c.raddr.port
            try:
                ipobj = ipaddress.ip_address(rip)
                if ipobj.is_loopback:
                    continue
            except ValueError:
                continue
            if c.pid and c.pid not in names:
                try:
                    names[c.pid] = psutil.Process(c.pid).name()
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    names[c.pid] = None
            rhost = None
            local_dev = None
            if ipobj.is_private:
                d = self.inv.by_ip(rip)
                if d:
                    local_dev = d["id"]
                    rhost = self.inv.display_name(d)
            if not rhost:
                rhost = self._name_for(rip)
            svc, cat = services.lookup(rhost)
            rows.append({"pid": c.pid, "process": names.get(c.pid) if c.pid else None,
                         "proto": "tcp" if c.type == 1 else "udp", "laddr": f"{c.laddr.ip}:{c.laddr.port}",
                         "raddr": f"{rip}:{rport}", "rip": rip, "rhost": rhost, "rport": rport, "status": c.status,
                         "service": svc, "category": cat, "local_device": local_dev, "private": ipobj.is_private})
        rows.sort(key=lambda r: (r["status"] != "ESTABLISHED", r["process"] or "", r["rhost"] or ""))
        return rows[:limit], note

    # --- DNS --------------------------------------------------------------
    def dns_recent(self, minutes: int = 60, limit: int = 300, device_id: str | None = None) -> list[dict]:
        since = time.time() - minutes * 60
        if device_id:
            rows = self.db.all("SELECT * FROM dns_queries WHERE ts>=? AND device_id=? ORDER BY ts DESC LIMIT ?", (since, device_id, limit))
        else:
            rows = self.db.all("SELECT * FROM dns_queries WHERE ts>=? ORDER BY ts DESC LIMIT ?", (since, limit))
        out = []
        for r in rows:
            svc, cat = services.lookup(r["qname"])
            d = self.inv.get(r["device_id"]) if r["device_id"] else None
            out.append({"ts": r["ts"], "client_ip": r["client_ip"], "device_id": r["device_id"],
                        "device_name": self.inv.display_name(d) if d else r["client_ip"], "qname": r["qname"],
                        "qtype": r["qtype"], "rcode": r["rcode"], "service": svc, "category": cat})
        return out

    def dns_top(self, hours: int = 24, device_id: str | None = None, limit: int = 25) -> list[dict]:
        since = time.time() - hours * 3600
        q = "SELECT qname, COUNT(*) n FROM dns_queries WHERE ts>=?" + (" AND device_id=?" if device_id else "") + \
            " GROUP BY qname ORDER BY n DESC LIMIT ?"
        rows = self.db.all(q, (since, device_id, limit) if device_id else (since, limit))
        out = []
        for r in rows:
            svc, cat = services.lookup(r["qname"])
            out.append({"domain": r["qname"], "count": r["n"], "service": svc, "category": cat})
        return out

    # --- indicators -------------------------------------------------------
    def indicators(self, host_rows: list[dict], self_id: str | None) -> list[dict]:
        out = []
        since = time.time() - 15 * 60
        groups: dict[tuple, dict] = {}
        for r in self.db.all("SELECT ts, device_id, client_ip, qname FROM dns_queries WHERE ts>=?", (since,)):
            svc, cat = services.lookup(r["qname"])
            if not cat or cat in ("background", "cloud"):
                continue
            key = (r["device_id"] or r["client_ip"], cat, svc)
            g = groups.setdefault(key, {"count": 0, "first": r["ts"], "last": r["ts"], "names": set()})
            g["count"] += 1
            g["first"] = min(g["first"], r["ts"])
            g["last"] = max(g["last"], r["ts"])
            g["names"].add(r["qname"])
        for (dev, cat, svc), g in groups.items():
            d = self.inv.get(dev)
            strength = "strong" if g["count"] >= 5 else "weak"
            out.append({"device_id": dev, "device_name": self.inv.display_name(d) if d else dev, "kind": cat,
                        "label": services.CATEGORY_LABEL.get(cat, cat), "service": svc,
                        "evidence": f"{g['count']} DNS lookup{'s' if g['count'] != 1 else ''} in the last 15 min ({', '.join(sorted(g['names'])[:3])})",
                        "strength": strength, "first_ts": g["first"], "last_ts": g["last"], "source": "dns"})
        hc: dict[tuple, int] = defaultdict(int)
        for r in host_rows:
            if r["category"] and r["category"] not in ("background", "cloud") and r["status"] in ("ESTABLISHED", "NONE"):
                hc[(r["category"], r["service"], r["process"])] += 1
        for (cat, svc, proc), n in hc.items():
            out.append({"device_id": self_id, "device_name": "This computer", "kind": cat,
                        "label": services.CATEGORY_LABEL.get(cat, cat), "service": svc,
                        "evidence": f"{n} open connection(s) from {proc or 'a process'}", "strength": "strong",
                        "first_ts": None, "last_ts": time.time(), "source": "host"})
        for a in self.agents_getter():
            rep = a.get("report") or {}
            for c in rep.get("connections") or []:
                svc, cat = services.lookup(c.get("rhost"))
                if cat and cat not in ("background", "cloud"):
                    out.append({"device_id": a.get("device_id"), "device_name": a.get("hostname"), "kind": cat,
                                "label": services.CATEGORY_LABEL.get(cat, cat), "service": svc,
                                "evidence": f"{c.get('process') or 'process'} → {c.get('rhost')}", "strength": "strong",
                                "first_ts": None, "last_ts": a.get("last_report"), "source": "agent"})
        # de-duplicate agent rows
        seen, uniq = set(), []
        for i in out:
            k = (i["device_id"], i["kind"], i["service"], i["source"])
            if k not in seen:
                seen.add(k)
                uniq.append(i)
        return sorted(uniq, key=lambda i: -(i["last_ts"] or 0))

    def unusual(self, host_rows: list[dict]) -> list[dict]:
        out = []
        for r in host_rows:
            if not r["private"] and r["rport"] in services.SUSPICIOUS_PORTS:
                out.append({"device_id": None, "text": f"{r['process'] or 'A process'} on this computer is connected to "
                            f"{r['raddr']} on port {r['rport']} ({services.SUSPICIOUS_PORTS[r['rport']]})",
                            "evidence": f"{r['laddr']} → {r['raddr']} {r['status']}", "severity": "medium"})
        since = time.time() - 24 * 3600
        rows = self.db.all("SELECT device_id, client_ip, qname, COUNT(*) n FROM dns_queries WHERE ts>=? GROUP BY device_id, qname", (since,))
        per_dev: Counter = Counter()
        for r in rows:
            q = r["qname"] or ""
            tld = q.rsplit(".", 1)[-1] if "." in q else ""
            dev = r["device_id"] or r["client_ip"]
            per_dev[dev] += 1
            d = self.inv.get(dev) if dev else None
            name = self.inv.display_name(d) if d else dev
            if services.entropy_suspicious(q):
                out.append({"device_id": dev, "text": f"{name} looked up a random-looking name: {q}",
                            "evidence": f"{r['n']} lookup{'s' if r['n'] != 1 else ''} in 24 h", "severity": "low"})
            elif tld in services.SUSPICIOUS_TLDS:
                out.append({"device_id": dev, "text": f"{name} looked up {q} (TLD .{tld} is frequently abused)",
                            "evidence": f"{r['n']} lookup{'s' if r['n'] != 1 else ''} in 24 h", "severity": "low"})
        for dev, n in per_dev.items():
            d = self.inv.get(dev) if dev else None
            cat = ((d or {}).get("category") or {}).get("value")
            if cat in ("iot", "camera", "hub") and n > 150:
                out.append({"device_id": dev, "text": f"{self.inv.display_name(d)} (a {cat} device) contacted {n} different domains in 24 h",
                            "evidence": "Smart-home devices usually talk to a handful of cloud endpoints.", "severity": "medium"})
        return out[:100]

    def timeline(self, hours: int = 24, limit: int = 200) -> list[dict]:
        since = time.time() - hours * 3600
        items = []
        for r in self.db.all("SELECT ts, device_id, kind, detail FROM device_events WHERE ts>=? ORDER BY ts DESC LIMIT ?", (since, limit)):
            d = self.inv.get(r["device_id"])
            name = self.inv.display_name(d) if d else r["device_id"]
            text = {"joined": f"{name} joined the network", "left": f"{name} left the network",
                    "new": f"New device discovered: {name}"}.get(r["kind"], f"{name}: {r['kind']}")
            items.append({"ts": r["ts"], "kind": r["kind"], "device_id": r["device_id"], "text": text, "severity": None})
        for r in self.db.all("SELECT ts, severity, title, device_id FROM security_events WHERE ts>=? ORDER BY ts DESC LIMIT ?", (since, limit)):
            items.append({"ts": r["ts"], "kind": "security", "device_id": r["device_id"], "text": r["title"], "severity": r["severity"]})
        for r in self.db.all("SELECT start, end FROM outages WHERE start>=? ORDER BY start DESC", (since,)):
            items.append({"ts": r["start"], "kind": "outage", "device_id": None,
                          "text": "Internet outage" + (f" ({int(r['end'] - r['start'])} s)" if r["end"] else " (ongoing)"),
                          "severity": "high"})
        for r in self.db.all("SELECT ts, data FROM speedtests WHERE ts>=? ORDER BY ts DESC", (since,)):
            import json
            d = json.loads(r["data"])
            items.append({"ts": r["ts"], "kind": "speedtest", "device_id": None,
                          "text": f"Speed test: {d.get('download_mbps', 0):.0f} ↓ / {d.get('upload_mbps', 0):.0f} ↑ Mbps", "severity": None})
        # first lookup of each service per device in the window
        firsts = self.db.all("SELECT device_id, client_ip, qname, MIN(ts) ts FROM dns_queries WHERE ts>=? GROUP BY device_id, qname", (since,))
        seen = set()
        for r in sorted(firsts, key=lambda r: r["ts"]):
            svc, cat = services.lookup(r["qname"])
            if not svc or cat in ("background", "cloud", "ads"):
                continue
            k = (r["device_id"] or r["client_ip"], svc)
            if k in seen:
                continue
            seen.add(k)
            d = self.inv.get(r["device_id"]) if r["device_id"] else None
            items.append({"ts": r["ts"], "kind": "activity", "device_id": r["device_id"],
                          "text": f"{self.inv.display_name(d) if d else r['client_ip']} started contacting {svc}", "severity": None})
        return sorted(items, key=lambda i: -i["ts"])[:limit]
