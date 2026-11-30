"""The engine: owns state, runs background loops and jobs, and feeds the API."""

from __future__ import annotations

import hashlib
import json
import secrets
import socket
import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor

import psutil

from . import facts as F
from . import diagnosis, security, speedtest
from .activity import AGENT_PROVIDES, NETWORK_AVAILABLE, NETWORK_UNAVAILABLE, Activity
from .db import DB
from .discovery import mdns, neighbors, oui, scan, ssdp
from .discovery.inventory import Inventory
from .dnslog import DNSLogger
from .monitor import Monitor
from .probes import interface, internet, wifi
from .router import Router
from .settings import Settings
from .util import (IS_LINUX, IS_MAC, IS_WIN, is_privileged, log, norm_mac, os_name, os_version, python_version,
                   reverse_dns, which)


class Jobs:
    def __init__(self, bus):
        self.bus = bus
        self.jobs: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._running: dict[str, str] = {}

    def start(self, kind: str, fn, *args) -> str:
        with self._lock:
            if kind in self._running and self.jobs[self._running[kind]]["status"] in ("queued", "running"):
                return self._running[kind]
            jid = uuid.uuid4().hex[:10]
            job = {"id": jid, "kind": kind, "status": "queued", "progress": 0.0, "message": "Queued", "result": None,
                   "started": time.time(), "finished": None}
            self.jobs[jid] = job
            self._running[kind] = jid
            if len(self.jobs) > 50:
                for old in sorted(self.jobs.values(), key=lambda j: j["started"])[:-50]:
                    self.jobs.pop(old["id"], None)

        def progress(p: float, msg: str) -> None:
            job.update(progress=round(max(0.0, min(1.0, p)), 3), message=msg, status="running")
            self.bus("job", dict(job))

        def runner():
            progress(0.0, "Starting")
            try:
                job["result"] = fn(progress, *args)
                job.update(status="done", progress=1.0, message="Done")
            except Exception as e:  # report, never crash the server
                log.debug("job %s failed: %s", kind, traceback.format_exc())
                job.update(status="error", message=str(e) or type(e).__name__)
            job["finished"] = time.time()
            self.bus("job", dict(job))

        threading.Thread(target=runner, name=f"job-{kind}", daemon=True).start()
        return jid

    def get(self, jid: str) -> dict | None:
        return self.jobs.get(jid)

    def recent(self) -> list[dict]:
        return sorted(self.jobs.values(), key=lambda j: -j["started"])[:20]


class Engine:
    def __init__(self, db_path=None, port: int = 8640):
        self.port = port
        self.db = DB(db_path)
        self.settings = Settings(self.db)
        self._subs: list = []
        self.jobs = Jobs(self.publish)
        self.inv = Inventory(self.db, self.publish)
        self.net: dict = {"_iface": None}
        self.wifi_scan: list[dict] = []
        self.internet: dict = {}
        self.resolver_egress: dict = {}
        self.router = Router(self.settings)
        self.agents_cache: dict[str, dict] = {}
        self._load_agents()
        self.activity = Activity(self.db, self.inv, lambda: list(self.agents_cache.values()))
        self.sec = security.SecurityStore(self.db, self.publish)
        self.monitor = Monitor(self.db, self.settings, self._net_brief, self.publish)
        self.dns = DNSLogger(self.db, self._device_for_ip, self._dns_upstream)
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []
        self.discovery_ts: float | None = None
        self.methods_used: list[str] = []
        self.mdns_count = 0
        self.ssdp_count = 0

    # --- pub/sub ------------------------------------------------------------
    def subscribe(self, cb) -> None:
        self._subs.append(cb)

    def unsubscribe(self, cb) -> None:
        if cb in self._subs:
            self._subs.remove(cb)

    def publish(self, kind: str, data) -> None:
        for cb in list(self._subs):
            try:
                cb(kind, data)
            except Exception:
                pass

    # --- helpers --------------------------------------------------------------
    def _net_brief(self) -> dict:
        dns = F.val(self.net.get("dns_servers"), []) or []
        return {"iface": self.net.get("_iface"), "gateway": self.net.get("_gateway"),
                "dns": [s for s in dns if not s.startswith("127.")] or dns}

    def _device_for_ip(self, ip: str) -> str | None:
        if ip.startswith("127.") or ip == "::1":
            ip = self.net.get("_ipv4") or ip
        d = self.inv.by_ip(ip)
        return d["id"] if d else None

    def _dns_upstream(self) -> str | None:
        up = self.settings.get("dns_upstream")
        if up:
            return up
        servers = [s for s in (F.val(self.net.get("dns_servers"), []) or []) if not s.startswith("127.")]
        return servers[0] if servers else (self.net.get("_gateway") or "1.1.1.1")

    def ctx(self) -> dict:
        iv = self.settings.get("discovery_interval_s") or 120
        return {"cidr": self.net.get("_cidr"), "own_ip": self.net.get("_ipv4"), "own_mac": self.net.get("_mac"),
                "gateway": self.net.get("_gateway"), "iface_type": self.net.get("_type"),
                "offline_after_s": max(600, iv * 3)}

    # --- network refresh -----------------------------------------------------
    def refresh_network(self, with_internet: bool = True) -> dict:
        n = interface.collect()
        w, nearby = wifi.collect(n.get("_iface"), n.get("_type"))
        n["wifi"] = w
        self.wifi_scan = nearby
        if with_internet:
            servers = [s for s in (F.val(n.get("dns_servers"), []) or []) if not s.startswith("127.")]
            wan_ip = (self.router.wan or {}).get("external_ip")
            self.internet = internet.collect(n.get("_ipv4"), servers, bool(self.settings.get("consent_external_lookups")), wan_ip)
            if self.settings.get("consent_external_lookups"):
                self.resolver_egress = internet.dns_resolver_egress(servers or F.val(n.get("dns_servers"), []) or [])
        n.update({k: self.internet.get(k) for k in ("public", "connectivity", "nat") if self.internet.get(k)})
        n["updated"] = time.time()
        self.net = n
        return n

    def network_view(self) -> dict:
        n = self.net
        out = {k: v for k, v in n.items() if not k.startswith("_")}
        gw_dev = self.inv.by_ip(n.get("_gateway"))
        rs = self.router.summary(n.get("_gateway"), F.val(gw_dev.get("vendor")) if gw_dev else None, self.settings.get("consent_active_scan"))
        det = rs["detected"]
        out["router"] = {"vendor": det["vendor"], "model": det["model"], "admin_url": det["admin_url"], "firmware": det["firmware"]}
        empty = F.unavailable("Not measured yet")
        out.setdefault("public", {k: empty for k in ("ip", "ipv6", "isp", "asn", "location")})
        out.setdefault("connectivity", {k: empty for k in ("internet", "ipv6_internet", "dns_working")})
        out.setdefault("nat", {"type": empty, "cgnat": empty, "double_nat": empty})
        out["nearby_networks"] = self.wifi_scan[:60]
        return out

    # --- discovery -----------------------------------------------------------
    def discover(self, progress=None, active: bool = False) -> dict:
        p = progress or (lambda *_: None)
        if not self.net.get("_iface"):
            self.refresh_network(with_internet=False)
        cidr, own_ip = self.net.get("_cidr"), self.net.get("_ipv4")
        used = []
        if active:
            if not self.settings.get("consent_active_scan"):
                raise PermissionError("Active scanning is off. Enable it in Settings first.")
            if not cidr:
                raise RuntimeError("No IPv4 subnet to sweep")
            p(0.02, f"Sweeping {cidr}")
            scan.sweep(cidr, own_ip, lambda f, m: p(0.02 + f * 0.4, m))
            used.append("subnet sweep")
        p(0.45, "Reading neighbour table")
        arp, arp_src = neighbors.arp_table()
        used.append(arp_src)
        obs = [{"mac": e["mac"], "ip": e["ip"] if not e["v6"] else None, "ipv6": [e["ip"]] if e["v6"] else [],
                "source": "arp" if not e["v6"] else "ndp"} for e in arp]
        p(0.55, "Listening for mDNS / Bonjour")
        found = mdns.browse(4.0)
        self.mdns_count = len(found)
        if mdns.HAVE_ZEROCONF:
            used.append("mDNS")
        for m in found:
            names = {}
            if m.get("hostname"):
                names["mdns"] = m["hostname"].removesuffix(".local")
            obs.append({"ip": m.get("ip"), "ipv6": m.get("ipv6") or [], "source": "mdns", "names": names,
                        "services": [{"type": m["type"], "name": m["name"], "source": "mdns", "port": m.get("port"),
                                      "detail": m.get("props") or {}}]})
        p(0.75, "Asking UPnP devices to identify themselves")
        try:
            up = ssdp.discover(3.0, source_ip=own_ip)
        except OSError:
            up = []
        self.ssdp_count = len(up)
        used.append("SSDP/UPnP")
        for u in up:
            names = {}
            descs = u.get("descriptions") or []
            fn = next((d.get("friendly_name") for d in descs if d.get("friendly_name")), None)
            if fn:
                names["upnp"] = fn
            obs.append({"ip": u["ip"], "source": "upnp", "names": names,
                        "services": [{"type": d.get("device_type") or "upnp", "name": d.get("friendly_name"), "source": "upnp",
                                      "detail": {k: d.get(k) for k in ("manufacturer", "model_name", "model_number", "device_type", "presentation_url")}}
                                     for d in descs] + [{"type": "ssdp-server", "name": s, "source": "upnp", "detail": {}} for s in u.get("servers", [])[:2]]})
        rh = self.router.client_hints()
        if rh:
            used.append("router")
            obs += rh
        ips = [o["ip"] for o in obs if o.get("ip")]
        todo = self.inv.needs_ptr(list(dict.fromkeys(ips)))
        if todo:
            p(0.85, "Looking up names")
            with ThreadPoolExecutor(max_workers=16) as ex:
                for ip, name in zip(todo, ex.map(lambda i: reverse_dns(i, 1.5), todo)):
                    if name:
                        obs.append({"ip": ip, "source": "dns", "names": {"dns": name}})
        if own_ip:
            obs.append({"ip": own_ip, "mac": self.net.get("_mac"), "source": "self",
                        "names": {"dns": socket.gethostname()}})
        gw = self.net.get("_gateway")
        if gw and not any(o.get("ip") == gw for o in obs):
            obs.append({"ip": gw, "source": "routing table"})
        res = self.inv.observe(obs, self.ctx())
        self.discovery_ts = time.time()
        self.methods_used = list(dict.fromkeys(used))
        p(1.0, f"{res['seen']} devices seen, {len(res['new'])} new")
        return {"seen": res["seen"], "new": len(res["new"]), "methods": self.methods_used}

    def port_scan(self, progress=None, ids: list[str] | None = None, services_detect: bool = False) -> dict:
        if not self.settings.get("consent_active_scan"):
            raise PermissionError("Active scanning is off. Enable it in Settings first.")
        p = progress or (lambda *_: None)
        devs = [d for d in self.inv.snapshot() if d.get("online") and d.get("ip") and not d.get("is_self")
                and (not ids or d["id"] in ids)]
        res = scan.probe_many([d["ip"] for d in devs], lambda f, m: p(f * (0.7 if services_detect else 0.95), m))
        if services_detect and which("nmap"):
            for i, d in enumerate(devs):
                ports = [x["port"] for x in res.get(d["ip"], [])]
                if ports:
                    p(0.7 + 0.28 * i / max(1, len(devs)), f"Service detection on {self.inv.display_name(d)}")
                    nm = {x["port"]: x for x in scan.nmap_services(d["ip"], ports)}
                    res[d["ip"]] = [{**x, **({"service": nm[x["port"]]["service"] or x["service"],
                                              "banner": nm[x["port"]]["banner"] or x["banner"], "source": "nmap -sV"}
                                             if x["port"] in nm else {})} for x in res[d["ip"]]]
        obs = [{"mac": d.get("mac"), "ip": d["ip"], "ports": res.get(d["ip"], []), "ports_complete": True, "source": "port_check"}
               for d in devs]
        self.inv.observe(obs, self.ctx())
        self.run_security()
        return {"devices": len(devs), "open_ports": sum(len(v) for v in res.values())}

    # --- security ------------------------------------------------------------
    def run_security(self, progress=None) -> dict:
        devs = self.inv.snapshot()
        for d in devs:
            d["_name"] = self.inv.display_name(d)
        host_rows, _ = self.activity.host_connections()
        gw_dev = self.inv.by_ip(self.net.get("_gateway"))
        rsum = self.router.summary(self.net.get("_gateway"), F.val(gw_dev.get("vendor")) if gw_dev else None,
                                   self.settings.get("consent_active_scan"))
        result = security.assess({
            "devices": devs, "net": self.network_view(), "wifi_scan": self.wifi_scan, "router": rsum,
            "router_data": self.router.adapter_data, "unusual": self.activity.unusual(host_rows),
            "resolver_egress": self.resolver_egress, "settings": self.settings.all(),
        })
        return self.sec.apply(result)

    def security_view(self) -> dict:
        if not self.sec.last:
            return {"score": None, "grade": None, "last_run": None, "summary": "Assessment has not run yet.",
                    "findings": [], "devices": [], "checks": []}
        return self.sec.last

    # --- speed test ------------------------------------------------------------
    def run_speedtest(self, progress) -> dict:
        if not self.settings.get("consent_external_lookups"):
            raise PermissionError("External lookups are off in Settings; the speed test needs speed.cloudflare.com.")
        rate = F.val((self.net.get("wifi") or {}).get("tx_rate_mbps"))
        res = speedtest.run(progress, wifi_link_mbps=rate, iface=self.net.get("_iface"))
        res["diagnosis"] = diagnosis.diagnose(self.network_view(), self.monitor.snapshot(), res, self.settings.all(), self.last_lan_test())
        self.db.execute("INSERT INTO speedtests(id,ts,data) VALUES(?,?,?)", (res["id"], res["ts"], json.dumps(res)))
        return res

    def speed_history(self, limit: int = 50) -> list[dict]:
        return [json.loads(r["data"]) for r in self.db.all("SELECT data FROM speedtests ORDER BY ts DESC LIMIT ?", (limit,))]

    def last_lan_test(self) -> dict | None:
        r = self.db.one("SELECT data FROM lan_tests ORDER BY ts DESC LIMIT 1")
        return json.loads(r["data"]) if r else None

    def current_diagnosis(self) -> dict:
        hist = self.speed_history(1)
        return diagnosis.diagnose(self.network_view(), self.monitor.snapshot(), hist[0] if hist else None,
                                  self.settings.all(), self.last_lan_test())

    # --- agents ----------------------------------------------------------------
    def _load_agents(self) -> None:
        for r in self.db.all("SELECT * FROM agents"):
            self.agents_cache[r["id"]] = {**r, "report": json.loads(r["report"]) if r["report"] else None}

    def new_agent_token(self) -> dict:
        if not self.settings.get("agent_pairing_enabled"):
            raise PermissionError("Agent pairing is disabled in Settings.")
        token = secrets.token_urlsafe(24)
        aid = uuid.uuid4().hex[:10]
        self.db.execute("INSERT INTO agents(id,token_hash,created) VALUES(?,?,?)",
                        (aid, hashlib.sha256(token.encode()).hexdigest(), time.time()))
        self.agents_cache[aid] = {"id": aid, "token_hash": None, "device_id": None, "hostname": None, "os": None,
                                  "created": time.time(), "last_report": None, "report": None}
        host = self.net.get("_ipv4") or "127.0.0.1"
        bind_lan = self.settings.get("bind_lan")
        server = f"http://{host if bind_lan else '127.0.0.1'}:{self.port}"
        note = None if bind_lan else ("NetIntel is listening on this computer only. To pair other devices, enable "
                                      "'Allow access from my local network' in Settings and restart NetIntel.")
        return {"id": aid, "token": token, "server": server, "note": note,
                "command": f"python3 netintel_agent.py --server {server} --token {token}"}

    def agent_report(self, token: str, report: dict) -> dict:
        h = hashlib.sha256(token.encode()).hexdigest()
        row = self.db.one("SELECT id FROM agents WHERE token_hash=?", (h,))
        if not row:
            raise PermissionError("Unknown agent token")
        aid = row["id"]
        system = report.get("system") or {}
        macs = [norm_mac(m) for m in system.get("macs") or []]
        dev = next((self.inv.get(m) for m in macs if m and self.inv.get(m)), None)
        if not dev:
            dev = next((self.inv.by_ip(ip) for ip in system.get("ips") or [] if self.inv.by_ip(ip)), None)
        now = time.time()
        clean = _clean_report(report)
        self.db.execute("UPDATE agents SET device_id=?, hostname=?, os=?, last_report=?, report=? WHERE id=?",
                        (dev["id"] if dev else None, system.get("hostname"), system.get("os"), now, json.dumps(clean), aid))
        created = (self.agents_cache.get(aid) or {}).get("created")
        self.agents_cache[aid] = {"id": aid, "created": created, "device_id": dev["id"] if dev else None, "hostname": system.get("hostname"),
                                  "os": system.get("os"), "last_report": now, "report": clean}
        if dev and system.get("os"):
            dev["agent_os"] = system["os"]
        return {"ok": True, "device_id": dev["id"] if dev else None, "interval_s": 15}

    def agents_view(self) -> list[dict]:
        now = time.time()
        return [{"id": a["id"], "device_id": a.get("device_id"), "hostname": a.get("hostname"), "os": a.get("os"),
                 "last_report": a.get("last_report"), "created": a.get("created"),
                 "online": bool(a.get("last_report") and now - a["last_report"] < 90)} for a in self.agents_cache.values()]

    def agent_for_device(self, dev_id: str) -> dict | None:
        for a in self.agents_cache.values():
            if a.get("device_id") == dev_id:
                return a
        return None

    def delete_agent(self, aid: str) -> bool:
        self.agents_cache.pop(aid, None)
        return self.db.execute("DELETE FROM agents WHERE id=?", (aid,)).rowcount > 0

    # --- capabilities --------------------------------------------------------
    def capabilities(self) -> dict:
        tools_spec = [
            ("ip", "Linux routing and neighbour tables"), ("iw", "Linux Wi-Fi link details"), ("nmcli", "NetworkManager Wi-Fi/DNS/DHCP details"),
            ("resolvectl", "systemd-resolved DNS servers"), ("arp", "ARP table"), ("ndp", "IPv6 neighbour table (macOS)"),
            ("networksetup", "macOS interface types"), ("system_profiler", "macOS Wi-Fi details"), ("scutil", "macOS DNS configuration"),
            ("ipconfig", "DHCP lease details (macOS/Windows)"), ("netsh", "Windows Wi-Fi details"), ("ping", "ICMP fallback"),
            ("nmap", "Optional service/version detection"), ("nettop", "Per-process traffic (macOS agent)"), ("nethogs", "Per-process traffic (Linux agent)"),
        ]
        tools = [{"name": n, "available": bool(which(n)), "path": which(n), "purpose": p} for n, p in tools_spec
                 if not ((n in ("networksetup", "system_profiler", "scutil", "ndp", "nettop") and not IS_MAC) or
                         (n in ("netsh",) and not IS_WIN) or (n in ("ip", "iw", "nmcli", "resolvectl", "nethogs") and not IS_LINUX))]
        try:
            import openpyxl  # noqa
            xlsx = True
        except Exception:
            xlsx = False
        try:
            import reportlab  # noqa
            pdf = True
        except Exception:
            pdf = False
        priv = is_privileged()
        arp, arp_src = neighbors.arp_table()
        itype = self.net.get("_type")
        methods = [
            {"id": "interface", "name": "Interface, gateway, DNS, DHCP", "level": "passive", "available": bool(self.net.get("_iface")),
             "detail": f"Active interface {self.net.get('_iface')} ({itype})" if self.net.get("_iface") else "No active interface", "requires": None},
            {"id": "wifi", "name": "Wi-Fi link details", "level": "passive",
             "available": itype == "wifi" and F.val((self.net.get("wifi") or {}).get("rssi_dbm")) is not None,
             "detail": "Signal, channel, band, PHY mode, rate" if itype == "wifi" else f"Active interface is {itype or 'unknown'}, not Wi-Fi",
             "requires": "Wi-Fi connection" + ("; Location Services permission for SSID/BSSID on macOS" if IS_MAC else "")},
            {"id": "arp_table", "name": "ARP / neighbour table", "level": "passive", "available": arp_src != "unavailable",
             "detail": f"{len(arp)} entries via {arp_src}", "requires": None},
            {"id": "mdns", "name": "mDNS / Bonjour service discovery", "level": "passive", "available": mdns.HAVE_ZEROCONF,
             "detail": f"{self.mdns_count} service records in last discovery" if mdns.HAVE_ZEROCONF else "Install the 'zeroconf' Python package",
             "requires": None if mdns.HAVE_ZEROCONF else "pip install zeroconf"},
            {"id": "ssdp", "name": "SSDP / UPnP device descriptions", "level": "passive", "available": True,
             "detail": f"{self.ssdp_count} device(s) answered in last discovery", "requires": None},
            {"id": "host_conns", "name": "This computer's connections and processes", "level": "passive", "available": True,
             "detail": "All processes" if priv else "Own user's processes (run as administrator for all)", "requires": None},
            {"id": "sweep", "name": "Subnet sweep (fills the ARP table)", "level": "active", "available": bool(self.settings.get("consent_active_scan")),
             "detail": f"Up to {scan.MAX_SWEEP} addresses in {self.net.get('_cidr')}", "requires": "Active-scan consent in Settings"},
            {"id": "ports", "name": "TCP port check (curated list)", "level": "active", "available": bool(self.settings.get("consent_active_scan")),
             "detail": f"{len(scan.PORTS)} well-known ports per device", "requires": "Active-scan consent in Settings"},
            {"id": "nmap", "name": "Service/version detection (nmap)", "level": "active",
             "available": bool(which("nmap") and self.settings.get("consent_active_scan")),
             "detail": "nmap found" if which("nmap") else "nmap not installed", "requires": "nmap + active-scan consent"},
            {"id": "public", "name": "Public IP, ISP, NAT behaviour, DNS path", "level": "external",
             "available": bool(self.settings.get("consent_external_lookups")), "detail": "Cloudflare, STUN, Google resolver echo",
             "requires": "External-lookups consent"},
            {"id": "speedtest", "name": "Internet speed test", "level": "external", "available": bool(self.settings.get("consent_external_lookups")),
             "detail": "speed.cloudflare.com", "requires": "External-lookups consent"},
            {"id": "upnp_igd", "name": "Router via UPnP IGD", "level": "router", "available": bool(self.router.igd.device),
             "detail": self.router.igd.reason or "WAN status, counters, port mappings", "requires": "UPnP enabled on the router"},
            {"id": "router_login", "name": "Router integration (OpenWrt / TR-064)", "level": "router", "available": bool(self.router.adapter),
             "detail": self.router.adapter.name if self.router.adapter else "Not connected", "requires": "Router credentials (held in memory only)"},
            {"id": "dnslog", "name": "DNS logger (per-device lookups)", "level": "router", "available": self.dns.running,
             "detail": (f"Listening on UDP {self.dns.port}; {self.dns.queries} queries" if self.dns.running else self.dns.error or "Off"),
             "requires": "Enable in Settings and point devices' DNS at this computer"},
            {"id": "agent", "name": "Device agents", "level": "agent", "available": any(a["online"] for a in self.agents_view()),
             "detail": f"{len(self.agents_cache)} paired", "requires": "Install netintel_agent.py on devices you own"},
            {"id": "exports", "name": "Exports", "level": "passive", "available": True,
             "detail": "CSV" + (", Excel" if xlsx else "") + (", PDF" if pdf else ""),
             "requires": None if (xlsx and pdf) else "pip install openpyxl reportlab for Excel/PDF"},
        ]
        return {"platform": {"os": os_name(), "os_version": os_version(), "hostname": socket.gethostname(), "python": python_version(),
                             "privileged": priv, "arch": __import__("platform").machine()},
                "tools": tools, "methods": methods,
                "consent": {"active_scan": bool(self.settings.get("consent_active_scan")),
                            "external_lookups": bool(self.settings.get("consent_external_lookups"))},
                "levels": {"network": {"available": NETWORK_AVAILABLE, "unavailable": NETWORK_UNAVAILABLE}, "agent": AGENT_PROVIDES}}

    # --- loops ---------------------------------------------------------------
    def _loop(self, name: str, interval_fn, fn, initial_delay: float = 0) -> None:
        def run():
            if self._stop.wait(initial_delay):
                return
            while not self._stop.is_set():
                t0 = time.time()
                try:
                    fn()
                except Exception:
                    log.exception("%s loop failed", name)
                self._stop.wait(max(1, interval_fn() - (time.time() - t0)))
        t = threading.Thread(target=run, name=name, daemon=True)
        t.start()
        self._threads.append(t)

    def start(self) -> None:
        try:
            self.refresh_network(with_internet=False)
        except Exception:
            log.exception("initial network probe failed")
        for name, fn in (("counters", self.monitor.run_counters), ("quality", self.monitor.run_quality)):
            t = threading.Thread(target=fn, name=name, daemon=True)
            t.start()
            self._threads.append(t)
        self._loop("network", lambda: 60, lambda: self.refresh_network(with_internet=False), 60)
        self._loop("internet", lambda: 900, lambda: self.refresh_network(with_internet=True), 1)
        self._loop("discovery", lambda: self.settings.get("discovery_interval_s") or 120, lambda: self.discover(), 2)
        self._loop("router", lambda: 300, lambda: self.router.refresh(self.net.get("_gateway"), self.net.get("_ipv4"),
                                                                       bool(self.settings.get("consent_active_scan"))), 5)
        self._loop("wan", lambda: 10, self.router.poll_wan, 30)
        self._loop("security", lambda: 900, self.run_security, 20)
        self._loop("prune", lambda: 86400, lambda: self.db.prune(self.settings.get("retention_days") or 365), 300)
        self.apply_dns_logger()

    def apply_dns_logger(self) -> None:
        if self.settings.get("dns_logger_enabled"):
            port = int(self.settings.get("dns_logger_port") or 5353)
            if not self.dns.running or self.dns.port != port:
                self.dns.start(port)
        elif self.dns.running:
            self.dns.stop()

    def stop(self) -> None:
        self._stop.set()
        self.monitor.stop()
        self.dns.stop()
        self.router.disconnect()


def _clean_report(r: dict) -> dict:
    """Keep only expected fields from an agent; bound list sizes."""
    def lst(x, n):
        return x[:n] if isinstance(x, list) else []
    return {"ts": r.get("ts"), "system": r.get("system") if isinstance(r.get("system"), dict) else {},
            "cpu_pct": r.get("cpu_pct"), "mem": r.get("mem") if isinstance(r.get("mem"), dict) else {},
            "processes": lst(r.get("processes"), 60), "connections": lst(r.get("connections"), 300),
            "app_bandwidth": r.get("app_bandwidth") if isinstance(r.get("app_bandwidth"), dict) else {"available": False}}
