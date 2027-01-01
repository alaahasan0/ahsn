"""Active, consent-gated discovery. Gentle by design.

- Sweep: one tiny UDP datagram to the discard port of each address in your
  subnet (capped at 1024 addresses). That makes the OS resolve each address
  with ARP so live devices appear in the neighbour table. No ICMP privileges.
- Port check: a plain TCP connect to a short list of well-known ports, with low
  concurrency and short timeouts, then the connection is closed. Where a
  service announces itself on connect (SSH, FTP, Telnet, SMTP) the first line
  is kept; for HTTP a single HEAD request reads the Server header.
- Service detection: only if nmap is installed, `nmap -sV --version-light`
  on the ports we already found open.

No exploitation, no brute force, no credential testing, no UDP floods.
"""

from __future__ import annotations

import ipaddress
import socket
import ssl
import subprocess
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

from ..util import which

PORTS: dict[int, str] = {
    21: "FTP", 22: "SSH", 23: "Telnet", 25: "SMTP", 53: "DNS", 80: "HTTP", 81: "HTTP (alt)", 88: "Kerberos",
    110: "POP3", 111: "RPCbind", 135: "MS-RPC", 139: "NetBIOS", 143: "IMAP", 443: "HTTPS", 445: "SMB",
    515: "LPD", 548: "AFP", 554: "RTSP", 631: "IPP", 873: "rsync", 1080: "SOCKS proxy", 1400: "Sonos",
    1883: "MQTT", 2049: "NFS", 3000: "HTTP (dev)", 3306: "MySQL", 3389: "Remote Desktop", 5000: "UPnP / DSM",
    5001: "DSM HTTPS", 5357: "WSD", 5432: "PostgreSQL", 5555: "Android ADB", 5900: "VNC", 6379: "Redis",
    7000: "AirPlay", 8000: "HTTP (alt)", 8008: "Cast HTTP", 8009: "Google Cast", 8080: "HTTP (alt)",
    8081: "HTTP (alt)", 8123: "Home Assistant", 8443: "HTTPS (alt)", 8554: "RTSP (alt)", 8883: "MQTT (TLS)",
    9000: "HTTP (alt)", 9100: "JetDirect", 9200: "Elasticsearch", 9295: "PS Remote Play", 10000: "Webmin",
    27017: "MongoDB", 32400: "Plex", 34567: "DVR (XMEye)", 37777: "DVR (Dahua)", 49152: "UPnP", 62078: "Apple lockdownd",
}
BANNER_PORTS = {21, 22, 23, 25, 110, 143}
HTTP_PORTS = {80, 81, 3000, 5000, 8000, 8008, 8080, 8081, 8123, 9000, 10000, 32400, 49152}
HTTPS_PORTS = {443, 5001, 8443}
MAX_SWEEP = 1024


def sweep_targets(cidr: str, own_ip: str | None) -> list[str]:
    net = ipaddress.ip_network(cidr, strict=False)
    if net.num_addresses > MAX_SWEEP + 2 and own_ip:
        net = ipaddress.ip_network(f"{own_ip}/{32 - (MAX_SWEEP - 1).bit_length()}", strict=False)
    return [str(h) for h in net.hosts() if str(h) != own_ip][:MAX_SWEEP]


def sweep(cidr: str, own_ip: str | None, progress=None) -> int:
    targets = sweep_targets(cidr, own_ip)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sent = 0
    try:
        for i, ip in enumerate(targets):
            try:
                s.sendto(b"\x00", (ip, 9))
                sent += 1
            except OSError:
                pass
            if i % 32 == 31:
                time.sleep(0.05)  # ~600 packets/s at most; gentle on Wi-Fi
                if progress:
                    progress(i / len(targets), f"Sweeping {cidr}: {i + 1}/{len(targets)}")
    finally:
        s.close()
    time.sleep(2.0)  # let ARP replies arrive
    return sent


def _banner(sock: socket.socket, port: int, host: str) -> str | None:
    try:
        if port in BANNER_PORTS:
            sock.settimeout(1.5)
            data = sock.recv(256)
            return data.decode("utf-8", "replace").strip().splitlines()[0][:160] if data else None
        if port in HTTP_PORTS or port in HTTPS_PORTS:
            if port in HTTPS_PORTS:
                ctx = ssl.create_default_context()
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE  # reading the Server header of a LAN device only
                sock = ctx.wrap_socket(sock, server_hostname=host)
            sock.settimeout(1.5)
            sock.sendall(f"HEAD / HTTP/1.0\r\nHost: {host}\r\nUser-Agent: NetIntel/0.1\r\n\r\n".encode())
            data = sock.recv(2048).decode("latin-1", "replace")
            for line in data.split("\r\n"):
                if line.lower().startswith("server:"):
                    return line.split(":", 1)[1].strip()[:160]
            first = data.split("\r\n", 1)[0]
            return first[:80] if first.startswith("HTTP/") else None
    except (OSError, ssl.SSLError, IndexError):
        return None
    return None


def probe_host(ip: str, ports: list[int] | None = None, timeout: float = 0.8) -> list[dict]:
    found = []
    for port in ports or list(PORTS):
        try:
            sock = socket.create_connection((ip, port), timeout=timeout)
        except OSError:
            continue
        try:
            banner = _banner(sock, port, ip)
        finally:
            try:
                sock.close()
            except OSError:
                pass
        found.append({"port": port, "proto": "tcp", "service": PORTS.get(port, "unknown"), "banner": banner,
                      "source": "port_check"})
        time.sleep(0.01)
    return found


def probe_many(ips: list[str], progress=None, workers: int = 16) -> dict[str, list[dict]]:
    results: dict[str, list[dict]] = {}
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(probe_host, ip): ip for ip in ips}
        for i, fut in enumerate(futs):
            ip = futs[fut]
            try:
                results[ip] = fut.result()
            except Exception:
                results[ip] = []
            if progress:
                progress((i + 1) / max(1, len(ips)), f"Checked ports on {i + 1}/{len(ips)} devices")
    return results


def nmap_services(ip: str, ports: list[int], timeout: float = 120) -> list[dict]:
    exe = which("nmap")
    if not exe or not ports:
        return []
    args = [exe, "-sV", "--version-light", "-Pn", "-T3", "-n", "-p", ",".join(map(str, ports)), "-oX", "-", ip]
    try:
        out = subprocess.run(args, capture_output=True, timeout=timeout).stdout.decode("utf-8", "replace")
        root = ET.fromstring(out)
    except Exception:
        return []
    res = []
    for p in root.iter("port"):
        st = p.find("state")
        if st is None or st.get("state") != "open":
            continue
        svc = p.find("service")
        desc = None
        if svc is not None:
            desc = " ".join(x for x in (svc.get("product"), svc.get("version"), svc.get("extrainfo")) if x) or None
        res.append({"port": int(p.get("portid")), "proto": p.get("protocol"), "service": svc.get("name") if svc is not None else None,
                    "banner": desc, "source": "nmap -sV"})
    return res
