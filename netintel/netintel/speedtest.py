"""Internet speed test against Cloudflare's public speed endpoints (speed.cloudflare.com).

Download and upload use several parallel HTTPS streams for a fixed duration.
Latency is the HTTP round-trip time minus the server's own processing time
(reported in the Server-Timing header). Loaded latency is measured on a separate
connection while the download/upload is saturating the link.
"""

from __future__ import annotations

import http.client
import os
import re
import ssl
import statistics
import threading
import time
import urllib.parse
import uuid

from .monitor import Pinger, jitter
from .probes.internet import _ctx, cloudflare_meta

HOST = "speed.cloudflare.com"


def _conn(timeout: float = 15) -> http.client.HTTPSConnection:
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        p = urllib.parse.urlparse(proxy)
        c = http.client.HTTPSConnection(p.hostname, p.port or 8080, timeout=timeout, context=_ctx())
        c.set_tunnel(HOST, 443)
        return c
    return http.client.HTTPSConnection(HOST, 443, timeout=timeout, context=_ctx())


def _server_ms(resp: http.client.HTTPResponse) -> float:
    st = resp.getheader("Server-Timing") or ""
    m = re.search(r"dur=([\d.]+)", st)
    return float(m.group(1)) if m else 0.0


def http_rtt(conn: http.client.HTTPSConnection) -> float | None:
    try:
        t0 = time.perf_counter()
        conn.request("GET", "/__down?bytes=0", headers={"User-Agent": "NetIntel/0.1"})
        r = conn.getresponse()
        r.read()
        return max(0.1, (time.perf_counter() - t0) * 1000 - _server_ms(r))
    except (OSError, http.client.HTTPException):
        return None


class _Latency(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.samples: list[float] = []
        self.stop = threading.Event()

    def run(self):
        try:
            c = _conn(5)
        except OSError:
            return
        while not self.stop.is_set():
            r = http_rtt(c)
            if r is None:
                try:
                    c.close()
                    c = _conn(5)
                except OSError:
                    break
            else:
                self.samples.append(r)
            self.stop.wait(0.35)
        c.close()


_PAYLOAD: memoryview | None = None


def _payload() -> memoryview:
    """One shared 25 MB buffer of random bytes (incompressible) for all upload streams."""
    global _PAYLOAD
    if _PAYLOAD is None:
        _PAYLOAD = memoryview(os.urandom(25_000_000))
    return _PAYLOAD


def _transfer(direction: str, seconds: float, streams: int, progress, base: float, span: float) -> tuple[float, list[float]]:
    """Returns (Mbps, loaded latency samples)."""
    total = [0]
    lock = threading.Lock()
    stop = time.perf_counter() + seconds
    errors = []
    started = threading.Event()
    t_first = [None]

    def worker():
        size = 1_000_000
        try:
            c = _conn()
        except OSError as e:
            errors.append(e)
            return
        while time.perf_counter() < stop:
            try:
                if direction == "down":
                    c.request("GET", f"/__down?bytes={size}", headers={"User-Agent": "NetIntel/0.1"})
                    r = c.getresponse()
                    while True:
                        chunk = r.read(65536)
                        if not chunk:
                            break
                        if t_first[0] is None:
                            t_first[0] = time.perf_counter()
                            started.set()
                        with lock:
                            total[0] += len(chunk)
                        if time.perf_counter() >= stop:
                            break
                    if time.perf_counter() >= stop:
                        break
                else:
                    body = _payload()[:size]
                    if t_first[0] is None:
                        t_first[0] = time.perf_counter()
                        started.set()
                    c.request("POST", "/__up", body=body, headers={"User-Agent": "NetIntel/0.1",
                                                                   "Content-Type": "application/octet-stream"})
                    r = c.getresponse()
                    r.read()
                    with lock:
                        total[0] += len(body)
                size = min(size * 2, 25_000_000)  # grow until requests take a while
            except (OSError, http.client.HTTPException) as e:
                errors.append(e)
                try:
                    c.close()
                    c = _conn()
                except OSError:
                    break
        c.close()

    lat = _Latency()
    lat.start()
    threads = [threading.Thread(target=worker, daemon=True) for _ in range(streams)]
    for t in threads:
        t.start()
    t0 = time.perf_counter()
    while any(t.is_alive() for t in threads):
        time.sleep(0.25)
        if progress:
            el = time.perf_counter() - t0
            mbps = total[0] * 8 / max(0.01, (time.perf_counter() - (t_first[0] or t0))) / 1e6
            progress(base + span * min(1, el / seconds), f"{'Download' if direction == 'down' else 'Upload'}: {mbps:.1f} Mbps")
    lat.stop.set()
    lat.join(2)
    if not t_first[0] or total[0] == 0:
        raise RuntimeError(f"{direction}load failed: {errors[0] if errors else 'no data'}")
    elapsed = time.perf_counter() - t_first[0]
    return total[0] * 8 / elapsed / 1e6, lat.samples


def run(progress=None, wifi_link_mbps=None, iface=None, duration: float = 10, streams: int = 4) -> dict:
    p = progress or (lambda *_: None)
    p(0.02, "Locating test server")
    meta = cloudflare_meta()
    p(0.05, "Measuring idle latency")
    c = _conn(8)
    idle = [r for r in (http_rtt(c) for _ in range(20)) if r is not None]
    c.close()
    if not idle:
        raise RuntimeError("Could not reach speed.cloudflare.com")
    pinger = Pinger()
    loss_probe = {"sent": 0, "lost": 0}
    stop_loss = threading.Event()

    def loss_loop():
        while not stop_loss.is_set():
            loss_probe["sent"] += 1
            if pinger.ping("1.1.1.1", 1.5) is None:
                loss_probe["lost"] += 1
            stop_loss.wait(0.5)

    lt = threading.Thread(target=loss_loop, daemon=True)
    lt.start()
    try:
        down, lat_down = _transfer("down", duration, streams, p, 0.1, 0.45)
        up, lat_up = _transfer("up", duration, streams, p, 0.55, 0.4)
    finally:
        stop_loss.set()
        lt.join(2)
    p(0.98, "Finishing")
    med = lambda xs: round(statistics.median(xs), 1) if xs else None
    res = {
        "id": uuid.uuid4().hex[:12], "ts": time.time(),
        "download_mbps": round(down, 2), "upload_mbps": round(up, 2),
        "idle_latency_ms": med(idle), "idle_jitter_ms": round(jitter(idle), 2) if jitter(idle) is not None else None,
        "loaded_latency_down_ms": med(lat_down), "loaded_latency_up_ms": med(lat_up),
        "packet_loss_pct": round(100 * loss_probe["lost"] / loss_probe["sent"], 1) if loss_probe["sent"] else None,
        "loss_method": f"{pinger.method or 'probe'} to 1.1.1.1 during the test ({loss_probe['sent']} probes)",
        "server": {"provider": "Cloudflare", "colo": meta.get("colo"), "city": meta.get("city"),
                   "country": meta.get("country")},
        "isp": meta.get("asOrganization"), "asn": f"AS{meta['asn']}" if meta.get("asn") else None,
        "public_ip": meta.get("clientIp"), "wifi_link_mbps": wifi_link_mbps, "interface": iface,
        "streams": streams, "duration_s": duration,
    }
    return res
