"""SSDP / UPnP discovery.

Sends one standard M-SEARCH to the UPnP multicast group and reads the device
descriptions the devices publish for exactly this purpose (read-only HTTP GET).
"""

from __future__ import annotations

import re
import socket
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from ..util import is_private_ip

GROUP = ("239.255.255.250", 1900)


def search(seconds: float = 3.0, st: str = "ssdp:all", source_ip: str | None = None) -> list[dict]:
    msg = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n"
           f"MX: 2\r\nST: {st}\r\nUSER-AGENT: NetIntel/0.1 UPnP/1.1\r\n\r\n").encode()
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
    if source_ip:
        try:
            s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(source_ip))
        except OSError:
            pass
    s.settimeout(0.5)
    seen: dict[tuple, dict] = {}
    try:
        for _ in range(2):
            s.sendto(msg, GROUP)
        end = time.time() + seconds
        while time.time() < end:
            try:
                data, addr = s.recvfrom(8192)
            except socket.timeout:
                continue
            except OSError:
                break
            headers = {}
            for line in data.decode("utf-8", "replace").split("\r\n")[1:]:
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()
            key = (addr[0], headers.get("location"), headers.get("st"))
            seen[key] = {"ip": addr[0], "location": headers.get("location"), "server": headers.get("server"),
                         "st": headers.get("st"), "usn": headers.get("usn")}
    finally:
        s.close()
    return list(seen.values())


NS = re.compile(r"\{.*?\}")


def _strip(tag: str) -> str:
    return NS.sub("", tag)


def fetch_description(location: str, timeout: float = 3.0) -> dict | None:
    """Parse a UPnP device description XML. Only fetched from private LAN addresses."""
    try:
        host = urllib.parse.urlparse(location).hostname
    except ValueError:
        return None
    if not host or not is_private_ip(host):
        return None
    try:
        with urllib.request.urlopen(urllib.request.Request(location, headers={"User-Agent": "NetIntel/0.1"}),
                                    timeout=timeout) as r:
            body = r.read(512_000)
        root = ET.fromstring(body)
    except Exception:
        return None
    url_base = None
    for el in root.iter():
        if _strip(el.tag) == "URLBase" and el.text:
            url_base = el.text.strip()
    base = url_base or location
    dev = next((el for el in root.iter() if _strip(el.tag) == "device"), None)
    if dev is None:
        return None

    def field(node, name):
        for c in node:
            if _strip(c.tag) == name and c.text:
                return c.text.strip()
        return None

    services = []
    for svc in root.iter():
        if _strip(svc.tag) == "service":
            st = field(svc, "serviceType")
            ctrl = field(svc, "controlURL")
            if st:
                services.append({"type": st, "control_url": urllib.parse.urljoin(base, ctrl) if ctrl else None})
    device_types = [field(d, "deviceType") for d in root.iter() if _strip(d.tag) == "device"]
    return {
        "friendly_name": field(dev, "friendlyName"), "manufacturer": field(dev, "manufacturer"),
        "model_name": field(dev, "modelName"), "model_number": field(dev, "modelNumber"),
        "model_description": field(dev, "modelDescription"), "device_type": field(dev, "deviceType"),
        "presentation_url": field(dev, "presentationURL"), "device_types": [d for d in device_types if d],
        "services": services, "location": location,
    }


def discover(seconds: float = 3.0, source_ip: str | None = None) -> list[dict]:
    """M-SEARCH, then fetch each unique description once."""
    responses = search(seconds, source_ip=source_ip)
    by_loc: dict[str, dict | None] = {}
    out: dict[str, dict] = {}
    for r in responses:
        loc = r.get("location")
        if loc and loc not in by_loc:
            by_loc[loc] = fetch_description(loc)
        ip = r["ip"]
        entry = out.setdefault(ip, {"ip": ip, "servers": set(), "sts": set(), "descriptions": []})
        if r.get("server"):
            entry["servers"].add(r["server"])
        if r.get("st"):
            entry["sts"].add(r["st"])
        d = by_loc.get(loc) if loc else None
        if d and d not in entry["descriptions"]:
            entry["descriptions"].append(d)
    for e in out.values():
        e["servers"] = sorted(e["servers"])
        e["sts"] = sorted(e["sts"])
    return list(out.values())
