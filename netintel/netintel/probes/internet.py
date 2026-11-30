"""Public IP, ISP, connectivity and NAT behaviour.

External services contacted (only when "external lookups" is allowed in Settings):
- Cloudflare trace and speed metadata (public IP, ISP/ASN, nearest data centre)
- Public STUN servers (Google, Cloudflare) to classify NAT behaviour
- Google's resolver-echo record o-o.myaddr.l.google.com to see which DNS
  resolver actually answers your queries (DNS leak check)
None of them receive anything beyond the request itself.
"""

from __future__ import annotations

import json
import os
import socket
import ssl
import struct
import time
import urllib.request

from .. import dnsmini
from .. import facts as F
from ..util import is_cgnat, is_private_ip

UA = "NetIntel/0.1 (local home network dashboard)"


def _ctx() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    bundle = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if bundle and os.path.exists(bundle):
        ctx.load_verify_locations(bundle)
    return ctx


def http_get(url: str, timeout: float = 6.0) -> bytes | None:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout, context=_ctx()) as r:
            return r.read(1_000_000)
    except Exception:
        return None


def cloudflare_trace() -> dict:
    raw = http_get("https://www.cloudflare.com/cdn-cgi/trace")
    if not raw:
        return {}
    return dict(line.split("=", 1) for line in raw.decode("utf-8", "replace").splitlines() if "=" in line)


def cloudflare_meta() -> dict:
    raw = http_get("https://speed.cloudflare.com/meta")
    try:
        return json.loads(raw) if raw else {}
    except ValueError:
        return {}


def tcp_reachable(host: str, port: int = 443, timeout: float = 3.0) -> float | None:
    t0 = time.perf_counter()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return (time.perf_counter() - t0) * 1000
    except OSError:
        return None


def ipv6_reachable() -> bool | None:
    try:
        s = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    except OSError:
        return None
    s.settimeout(3)
    try:
        s.connect(("2606:4700:4700::1111", 443))
        return True
    except OSError:
        return False
    finally:
        s.close()


# --- STUN (RFC 5389) ------------------------------------------------------

STUN_SERVERS = [("stun.l.google.com", 19302), ("stun.cloudflare.com", 3478)]
MAGIC = 0x2112A442


def _stun_binding(sock: socket.socket, host: str, port: int) -> tuple[str, int] | None:
    try:
        addr = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_DGRAM)[0][4]
    except OSError:
        return None
    tid = os.urandom(12)
    req = struct.pack("!HHI", 0x0001, 0, MAGIC) + tid
    for _ in range(2):
        try:
            sock.sendto(req, addr)
            data, _ = sock.recvfrom(2048)
        except OSError:
            continue
        if len(data) < 20 or data[8:20] != tid:
            continue
        off = 20
        while off + 4 <= len(data):
            atype, alen = struct.unpack("!HH", data[off:off + 4])
            val = data[off + 4:off + 4 + alen]
            if atype in (0x0020, 0x0001) and len(val) >= 8 and val[1] == 1:
                p = struct.unpack("!H", val[2:4])[0]
                ip = struct.unpack("!I", val[4:8])[0]
                if atype == 0x0020:
                    p ^= MAGIC >> 16
                    ip ^= MAGIC
                return socket.inet_ntoa(struct.pack("!I", ip)), p
            off += 4 + alen + ((4 - alen % 4) % 4)
    return None


def nat_behaviour(local_ip: str | None) -> dict:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(2.5)
    try:
        s.bind(("0.0.0.0", 0))
        lport = s.getsockname()[1]
        maps = [m for m in (_stun_binding(s, h, p) for h, p in STUN_SERVERS) if m]
    finally:
        s.close()
    if not maps:
        return {"type": F.unavailable("STUN servers unreachable (UDP may be blocked by the network or firewall)", "STUN")}
    ip, port = maps[0]
    if local_ip and ip == local_ip:
        return {"type": F.measured("No NAT (public address on this host)", "STUN"), "mapped": maps}
    if len(maps) < 2:
        return {"type": F.inferred("NAT present (mapping behaviour unknown: only one STUN server answered)", "STUN"),
                "mapped": maps}
    same = maps[0] == maps[1]
    if same:
        t = "Endpoint-independent mapping (cone NAT: 'Open/Moderate' for games and calls)"
    else:
        t = "Endpoint-dependent mapping (symmetric NAT: 'Strict'; peer-to-peer may need relays)"
    note = f"Local UDP port {lport} mapped to " + ", ".join(f"{a}:{b}" for a, b in maps)
    return {"type": F.measured(t, "STUN (2 servers, same socket)", note), "mapped": maps}


def collect(local_ip: str | None, dns_servers: list[str], external_ok: bool, upnp_wan_ip: str | None = None) -> dict:
    out: dict = {}
    # Connectivity: a TCP connection to a well-known anycast resolver (no data sent).
    cf = tcp_reachable("1.1.1.1", 443)
    gg = tcp_reachable("8.8.8.8", 443) if cf is None else None
    up = cf is not None or gg is not None
    out["connectivity"] = {
        "internet": F.measured(up, "TCP connect to 1.1.1.1:443 / 8.8.8.8:443"),
        "ipv6_internet": (lambda r: F.measured(r, "TCP connect to 2606:4700:4700::1111") if r is not None
                          else F.unavailable("IPv6 is not enabled on this host"))(ipv6_reachable()),
    }
    dns_ok = None
    dns_ms = None
    for s in dns_servers or []:
        resp, ms = dnsmini.query(s, "www.example.com", "A")
        if resp:
            dns_ok, dns_ms = resp["rcode"] == "NOERROR", ms
            break
    if dns_ok is None:
        try:
            socket.getaddrinfo("www.example.com", 443)
            dns_ok = True
        except OSError:
            dns_ok = False
    out["connectivity"]["dns_working"] = F.measured(dns_ok, "query for www.example.com",
                                                    f"{dns_ms:.0f} ms" if dns_ms else None)
    public: dict = {}
    if external_ok and up:
        meta = cloudflare_meta()
        trace = cloudflare_trace() if not meta else {}
        ip = meta.get("clientIp") or trace.get("ip")
        public["ip"] = F.measured(ip, "Cloudflare")
        if ip and ":" in ip:
            public["ipv6"] = public["ip"]
        else:
            public["ipv6"] = F.unavailable("Your connection reached Cloudflare over IPv4")
        isp = meta.get("asOrganization")
        public["isp"] = F.measured(isp, "Cloudflare (ASN registry)") if isp else F.unavailable("ISP lookup failed")
        public["asn"] = F.measured(f"AS{meta['asn']}", "Cloudflare") if meta.get("asn") else F.unavailable("ASN lookup failed")
        loc = ", ".join(x for x in (meta.get("city"), meta.get("region"), meta.get("country")) if x)
        public["location"] = (F.inferred(loc, "IP geolocation (Cloudflare)", "IP geolocation is approximate and often shows your ISP's hub, not your home.")
                              if loc else F.unavailable("Location lookup failed"))
        public["colo"] = F.measured(meta.get("colo") or trace.get("colo"), "Cloudflare")
        out["_public_ip"] = ip
        nat = nat_behaviour(local_ip)
    else:
        why = ("External lookups are turned off in Settings." if not external_ok else "No internet connectivity.")
        for k in ("ip", "ipv6", "isp", "asn", "location", "colo"):
            public[k] = F.unavailable(why)
        nat = {"type": F.unavailable(why)}
        out["_public_ip"] = None
    out["public"] = public
    pub = out["_public_ip"]
    natd = {"type": nat["type"]}
    if local_ip and pub:
        natd["behind_nat"] = F.measured(local_ip != pub, "local vs public address")
    if upnp_wan_ip:
        if is_cgnat(upnp_wan_ip):
            natd["cgnat"] = F.measured(True, "router WAN address (UPnP)", f"Router WAN address {upnp_wan_ip} is in 100.64.0.0/10 (carrier-grade NAT).")
        else:
            natd["cgnat"] = F.measured(False, "router WAN address (UPnP)")
        if is_private_ip(upnp_wan_ip) and not is_cgnat(upnp_wan_ip):
            natd["double_nat"] = F.measured(True, "router WAN address (UPnP)", f"Router WAN address {upnp_wan_ip} is private: another router/modem is doing NAT upstream.")
        elif pub and upnp_wan_ip == pub:
            natd["double_nat"] = F.measured(False, "router WAN = public IP")
    natd.setdefault("cgnat", F.unavailable("Needs the router's WAN address (UPnP or router login) to compare with your public IP."))
    natd.setdefault("double_nat", F.unavailable("Needs the router's WAN address (UPnP or router login)."))
    out["nat"] = natd
    return out


def dns_resolver_egress(dns_servers: list[str]) -> dict:
    """Ask Google's echo record which IP our resolver uses upstream (DNS leak check)."""
    results = []
    for s in dns_servers[:3]:
        resp, ms = dnsmini.query(s, "o-o.myaddr.l.google.com", "TXT", timeout=3)
        if resp:
            vals = [a["value"] for a in resp["answers"] if a["type"] == "TXT"]
            egress = next((v for v in vals if not v.startswith("edns0")), None)
            if egress:
                results.append({"server": s, "egress": egress, "ms": ms})
    return {"results": results}
