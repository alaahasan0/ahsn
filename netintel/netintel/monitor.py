"""Live monitoring: interface throughput, latency, jitter, loss, DNS time, availability."""

from __future__ import annotations

import collections
import os
import re
import socket
import statistics
import struct
import threading
import time

import psutil

from . import dnsmini
from .util import IS_WIN, log, run


# --- latency probes -------------------------------------------------------

def _checksum(data: bytes) -> int:
    if len(data) % 2:
        data += b"\x00"
    s = sum(struct.unpack(f"!{len(data) // 2}H", data))
    s = (s >> 16) + (s & 0xFFFF)
    s += s >> 16
    return ~s & 0xFFFF


class Pinger:
    """ICMP echo without root where the OS allows it (macOS, most Linux), else system ping, else TCP."""

    def __init__(self):
        self.method = None
        self._seq = 0
        self._ident = os.getpid() & 0xFFFF

    def _icmp_dgram(self, host: str, timeout: float) -> float | None:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_ICMP)
        s.settimeout(timeout)
        try:
            self._seq = (self._seq + 1) & 0xFFFF
            payload = struct.pack("!d", time.perf_counter()) + b"netintel"
            hdr = struct.pack("!BBHHH", 8, 0, 0, self._ident, self._seq)
            pkt = struct.pack("!BBHHH", 8, 0, _checksum(hdr + payload), self._ident, self._seq) + payload
            t0 = time.perf_counter()
            s.sendto(pkt, (host, 0))
            while True:
                data, _ = s.recvfrom(1024)
                # Some kernels include the IP header on DGRAM ICMP sockets (macOS).
                if len(data) >= 20 and data[0] >> 4 == 4:
                    data = data[(data[0] & 0x0F) * 4:]
                if len(data) >= 8 and data[0] == 0:
                    seq = struct.unpack("!H", data[6:8])[0]
                    if seq == self._seq:
                        return (time.perf_counter() - t0) * 1000
                if time.perf_counter() - t0 > timeout:
                    return None
        except socket.timeout:
            return None
        finally:
            s.close()

    def _system_ping(self, host: str, timeout: float) -> float | None:
        if IS_WIN:
            out = run(["ping", "-n", "1", "-w", str(int(timeout * 1000)), host], timeout=timeout + 2, ok_codes=(0, 1))
        else:
            out = run(["ping", "-c", "1", "-W", str(max(1, int(timeout))), host], timeout=timeout + 2, ok_codes=(0, 1, 2))
        if not out:
            return None
        m = re.search(r"time[=<]\s*([\d.]+)\s*ms", out)
        return float(m.group(1)) if m else None

    def _tcp(self, host: str, timeout: float) -> float | None:
        for port in (443, 80, 53):
            t0 = time.perf_counter()
            try:
                with socket.create_connection((host, port), timeout=timeout):
                    return (time.perf_counter() - t0) * 1000
            except ConnectionRefusedError:
                return (time.perf_counter() - t0) * 1000  # a RST is still a round trip
            except OSError:
                continue
        return None

    def ping(self, host: str, timeout: float = 1.5) -> float | None:
        if self.method is None:
            for name, fn in (("icmp", self._icmp_dgram), ("system ping", self._system_ping), ("tcp connect", self._tcp)):
                try:
                    r = fn(host, timeout)
                except PermissionError:
                    continue
                except OSError:
                    continue
                if r is not None:
                    self.method = name
                    return r
            return None
        fn = {"icmp": self._icmp_dgram, "system ping": self._system_ping, "tcp connect": self._tcp}[self.method]
        try:
            return fn(host, timeout)
        except OSError:
            return None


def jitter(rtts: list[float]) -> float | None:
    """Mean absolute difference between consecutive RTTs (as used by most speed tests)."""
    if len(rtts) < 2:
        return None
    return statistics.fmean(abs(a - b) for a, b in zip(rtts, rtts[1:]))


# --- monitor --------------------------------------------------------------

class Monitor:
    def __init__(self, db, settings, get_net, bus=None):
        self.db = db
        self.settings = settings
        self.get_net = get_net  # callable -> {'iface', 'gateway', 'dns'}
        self.bus = bus
        self.pinger = Pinger()
        self.points = collections.deque(maxlen=3600)  # 1-s points: (ts, rx_bps, tx_bps)
        self.quality = collections.deque(maxlen=720)  # (ts, lat, jitter, loss, dns, up, gw_lat)
        self._probe_hist = collections.deque(maxlen=60)  # internet probe success/fail
        self._rtts = collections.deque(maxlen=20)
        self.started = time.time()
        self.iface = None
        self._base = None
        self._last = None
        self.rx_total = 0
        self.tx_total = 0
        self.latest = {"ts": time.time(), "rx_bps": None, "tx_bps": None, "rx_total": 0, "tx_total": 0,
                       "latency_gateway_ms": None, "latency_internet_ms": None, "jitter_ms": None, "loss_pct": None,
                       "dns_ms": None, "internet_up": None, "stability": None, "interface": None,
                       "counters_since": self.started, "probe_method": None}
        self._minute = None
        self._acc = None
        self._outage_id = None
        self._down_rounds = 0
        self._stop = threading.Event()

    # --- throughput -------------------------------------------------------
    def _sample_counters(self) -> None:
        net = self.get_net()
        iface = net.get("iface")
        counters = psutil.net_io_counters(pernic=True)
        c = counters.get(iface) if iface else None
        now = time.time()
        if c is None:
            self.latest.update(rx_bps=None, tx_bps=None, interface=iface)
            return
        if iface != self.iface:
            self.iface, self._last = iface, None
        if self._last:
            dt = now - self._last[0]
            drx = max(0, c.bytes_recv - self._last[1])
            dtx = max(0, c.bytes_sent - self._last[2])
            if dt > 0:
                rx_bps, tx_bps = drx * 8 / dt, dtx * 8 / dt
                self.rx_total += drx
                self.tx_total += dtx
                self.points.append((now, rx_bps, tx_bps))
                self.latest.update(rx_bps=rx_bps, tx_bps=tx_bps)
                self._accumulate(now, drx, dtx, rx_bps, tx_bps)
        self._last = (now, c.bytes_recv, c.bytes_sent)
        self.latest.update(ts=now, rx_total=self.rx_total, tx_total=self.tx_total, interface=iface)

    def _accumulate(self, now, drx, dtx, rx_bps, tx_bps) -> None:
        minute = int(now // 60 * 60)
        if self._minute is not None and minute != self._minute:
            self._flush_minute()
        if self._minute != minute:
            self._minute = minute
            self._acc = {"rx": 0, "tx": 0, "prx": 0.0, "ptx": 0.0, "lat": [], "jit": [], "loss": [], "dns": [],
                         "up": 0.0, "total": 0.0}
        a = self._acc
        a["rx"] += drx
        a["tx"] += dtx
        a["prx"] = max(a["prx"], rx_bps)
        a["ptx"] = max(a["ptx"], tx_bps)

    def _flush_minute(self) -> None:
        a = self._acc
        if not a or self._minute is None:
            return
        avg = lambda xs: statistics.fmean(xs) if xs else None
        self.db.execute(
            "INSERT OR REPLACE INTO samples(ts,iface,rx_bytes,tx_bytes,peak_rx_bps,peak_tx_bps,latency_ms,jitter_ms,"
            "loss_pct,dns_ms,up_s,total_s) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (self._minute, self.iface, a["rx"], a["tx"], a["prx"], a["ptx"], avg(a["lat"]), avg(a["jit"]),
             avg(a["loss"]), avg(a["dns"]), a["up"], a["total"]))

    # --- quality ----------------------------------------------------------
    def _quality_round(self) -> None:
        net = self.get_net()
        target = self.settings.get("ping_target") or "1.1.1.1"
        rtts = []
        for _ in range(3):
            r = self.pinger.ping(target)
            self._probe_hist.append(r is not None)
            if r is not None:
                rtts.append(r)
                self._rtts.append(r)
            time.sleep(0.1)
        gw = net.get("gateway")
        gw_lat = self.pinger.ping(gw, 1.0) if gw else None
        dns_ms = None
        for server in (net.get("dns") or [])[:1]:
            _, dns_ms = dnsmini.query(server, "www.google.com", "A", timeout=2)
        if dns_ms is None and not net.get("dns"):
            t0 = time.perf_counter()
            try:
                socket.getaddrinfo("www.google.com", 443)
                dns_ms = (time.perf_counter() - t0) * 1000
            except OSError:
                pass
        up = bool(rtts)
        if not up:
            from .probes.internet import tcp_reachable
            up = tcp_reachable(target, 443, 2.0) is not None or tcp_reachable("8.8.8.8", 443, 2.0) is not None
        loss = (100.0 * (1 - sum(self._probe_hist) / len(self._probe_hist))) if self._probe_hist else None
        lat = statistics.median(rtts) if rtts else None
        jit = jitter(list(self._rtts))
        now = time.time()
        self.quality.append((now, lat, jit, loss, dns_ms, up, gw_lat))
        self._track_outage(up, now)
        stability = self._stability()
        self.latest.update(latency_internet_ms=lat, latency_gateway_ms=gw_lat, jitter_ms=jit, loss_pct=loss,
                           dns_ms=dns_ms, internet_up=up, stability=stability, probe_method=self.pinger.method)
        if self._acc is not None:
            a = self._acc
            interval = self.settings.get("quality_interval_s") or 5
            a["total"] += interval
            a["up"] += interval if up else 0
            for key, v in (("lat", lat), ("jit", jit), ("loss", loss), ("dns", dns_ms)):
                if v is not None:
                    a[key].append(v)

    def _track_outage(self, up: bool, now: float) -> None:
        if up:
            self._down_rounds = 0
            if self._outage_id:
                self.db.execute("UPDATE outages SET end=? WHERE id=?", (now, self._outage_id))
                if self.bus:
                    self.bus("alert", {"id": f"outage-{self._outage_id}", "severity": "medium",
                                       "title": "Internet connection restored", "ts": now, "device_id": None})
                self._outage_id = None
        else:
            self._down_rounds += 1
            if self._down_rounds == 2 and not self._outage_id:
                cur = self.db.execute("INSERT INTO outages(start) VALUES(?)", (now - (self.settings.get('quality_interval_s') or 5),))
                self._outage_id = cur.lastrowid
                if self.bus:
                    self.bus("alert", {"id": f"outage-{self._outage_id}", "severity": "high",
                                       "title": "Internet connection lost", "ts": now, "device_id": None})

    def _stability(self) -> int | None:
        q = [x for x in self.quality if x[0] > time.time() - 3600]
        if len(q) < 3:
            return None
        losses = [x[3] for x in q if x[3] is not None]
        jits = [x[2] for x in q if x[2] is not None]
        down = sum(1 for x in q if not x[5]) / len(q)
        score = 100.0
        score -= min(40, (statistics.fmean(losses) if losses else 0) * 4)
        score -= min(25, max(0, (statistics.fmean(jits) if jits else 0) - 5) * 1.5)
        score -= min(35, down * 200)
        return int(max(0, round(score)))

    # --- loops ------------------------------------------------------------
    def run_counters(self) -> None:
        while not self._stop.is_set():
            t0 = time.time()
            try:
                self._sample_counters()
                if self.bus:
                    self.bus("live", self.snapshot())
            except Exception:  # never let monitoring die
                log.exception("counter sample failed")
            self._stop.wait(max(0.2, (self.settings.get("monitor_interval_s") or 1) - (time.time() - t0)))

    def run_quality(self) -> None:
        while not self._stop.is_set():
            t0 = time.time()
            try:
                self._quality_round()
            except Exception:
                log.exception("quality round failed")
            self._stop.wait(max(1, (self.settings.get("quality_interval_s") or 5) - (time.time() - t0)))

    def stop(self) -> None:
        self._stop.set()
        try:
            self._flush_minute()
        except Exception:
            pass

    # --- read API ---------------------------------------------------------
    def snapshot(self) -> dict:
        return dict(self.latest)

    def history(self, rng: str) -> dict:
        now = time.time()
        if rng in ("1m", "5m", "1h"):
            span = {"1m": 60, "5m": 300, "1h": 3600}[rng]
            step = {"1m": 1, "5m": 1, "1h": 10}[rng]
            pts = [p for p in self.points if p[0] >= now - span]
            q = [x for x in self.quality if x[0] >= now - span]
            buckets: dict[int, dict] = {}
            for ts, rx, tx in pts:
                b = buckets.setdefault(int(ts // step * step), {"rx": [], "tx": [], "lat": [], "jit": [], "loss": [], "dns": []})
                b["rx"].append(rx)
                b["tx"].append(tx)
            for ts, lat, jit, loss, dns, _up, _gw in q:
                b = buckets.setdefault(int(ts // step * step), {"rx": [], "tx": [], "lat": [], "jit": [], "loss": [], "dns": []})
                for k, v in (("lat", lat), ("jit", jit), ("loss", loss), ("dns", dns)):
                    if v is not None:
                        b[k].append(v)
            avg = lambda xs: statistics.fmean(xs) if xs else None
            points = [{"ts": ts, "rx_bps": avg(b["rx"]), "tx_bps": avg(b["tx"]), "latency_ms": avg(b["lat"]),
                       "jitter_ms": avg(b["jit"]), "loss_pct": avg(b["loss"]), "dns_ms": avg(b["dns"])}
                      for ts, b in sorted(buckets.items())]
            return {"range": rng, "step": step, "points": points}
        rows = self.db.all("SELECT * FROM samples WHERE ts >= ? ORDER BY ts", (now - 86400,))
        points = [{"ts": r["ts"], "rx_bps": (r["rx_bytes"] or 0) * 8 / 60, "tx_bps": (r["tx_bytes"] or 0) * 8 / 60,
                   "latency_ms": r["latency_ms"], "jitter_ms": r["jitter_ms"], "loss_pct": r["loss_pct"],
                   "dns_ms": r["dns_ms"]} for r in rows]
        return {"range": "24h", "step": 60, "points": points}
