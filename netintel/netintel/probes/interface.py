"""Active interface, addressing, gateway, DNS and DHCP server: read-only, all platforms."""

from __future__ import annotations

import ipaddress
import json
import os
import re
import socket
import struct

import psutil

from .. import facts as F
from ..util import IS_LINUX, IS_MAC, IS_WIN, norm_mac, run, which


def _route_source_ip(target: str = "1.1.1.1", family=socket.AF_INET) -> str | None:
    """IP the OS would use to reach the internet. A UDP connect sends no packets."""
    s = socket.socket(family, socket.SOCK_DGRAM)
    try:
        s.connect((target, 53))
        return s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()


def _iface_for_ip(ip: str | None) -> str | None:
    if not ip:
        return None
    for name, addrs in psutil.net_if_addrs().items():
        for a in addrs:
            if a.address.split("%")[0] == ip:
                return name
    return None


# --- default gateway ------------------------------------------------------

def _linux_gateway() -> tuple[str | None, str | None]:
    try:
        with open("/proc/net/route") as fh:
            next(fh)
            best = None
            for line in fh:
                p = line.split()
                if len(p) >= 8 and p[1] == "00000000" and int(p[3], 16) & 2:
                    metric = int(p[6])
                    gw = socket.inet_ntoa(struct.pack("<L", int(p[2], 16)))
                    if best is None or metric < best[2]:
                        best = (p[0], gw, metric)
            if best:
                return best[0], best[1]
    except (OSError, ValueError, StopIteration):
        pass
    out = run(["ip", "-4", "route", "show", "default"])
    if out:
        m = re.search(r"default via (\S+) dev (\S+)", out)
        if m:
            return m.group(2), m.group(1)
    return None, None


def _mac_gateway() -> tuple[str | None, str | None]:
    out = run(["route", "-n", "get", "default"])
    if not out:
        return None, None
    gw = re.search(r"gateway:\s*(\S+)", out)
    iface = re.search(r"interface:\s*(\S+)", out)
    return (iface.group(1) if iface else None), (gw.group(1) if gw else None)


def _win_gateway() -> tuple[str | None, str | None]:
    out = run(["route", "print", "-4", "0.0.0.0"])
    if not out:
        return None, None
    best = None
    for line in out.splitlines():
        p = line.split()
        if len(p) >= 5 and p[0] == "0.0.0.0" and p[1] == "0.0.0.0":
            try:
                metric = int(p[4])
            except ValueError:
                continue
            if best is None or metric < best[2]:
                best = (p[3], p[2], metric)  # (local iface IP, gateway, metric)
    if best:
        return _iface_for_ip(best[0]), best[1]
    return None, None


def default_gateway() -> tuple[str | None, str | None, str]:
    if IS_LINUX:
        return (*_linux_gateway(), "/proc/net/route")
    if IS_MAC:
        return (*_mac_gateway(), "route get default")
    if IS_WIN:
        return (*_win_gateway(), "route print")
    return None, None, "unsupported OS"


def ipv6_gateway(iface: str | None) -> str | None:
    if IS_LINUX:
        out = run(["ip", "-6", "route", "show", "default"])
        if out:
            m = re.search(r"default via (\S+)", out)
            return m.group(1) if m else None
    if IS_MAC:
        out = run(["route", "-n", "get", "-inet6", "default"])
        if out:
            m = re.search(r"gateway:\s*(\S+)", out)
            return m.group(1) if m else None
    return None


# --- DNS ------------------------------------------------------------------

def dns_servers(iface: str | None) -> tuple[list[str], str]:
    servers: list[str] = []
    if IS_LINUX:
        if iface:
            out = run(["resolvectl", "dns", iface])
            if out:
                servers = re.findall(r"([0-9a-fA-F:.]{3,})", out.split(":", 1)[-1])
                servers = [s for s in servers if _is_ip(s)]
                if servers:
                    return servers, "resolvectl"
            out = run(["nmcli", "-t", "-g", "IP4.DNS,IP6.DNS", "device", "show", iface])
            if out:
                servers = [s.replace("\\:", ":") for line in out.splitlines() for s in line.split("|") if s.strip()]
                servers = [s for s in servers if _is_ip(s)]
                if servers:
                    return servers, "nmcli"
        try:
            with open("/etc/resolv.conf") as fh:
                servers = [l.split()[1] for l in fh if l.startswith("nameserver") and len(l.split()) > 1]
            return servers, "/etc/resolv.conf"
        except OSError:
            return [], "unavailable"
    if IS_MAC:
        out = run(["scutil", "--dns"])
        if out:
            block = out.split("resolver #2")[0]
            servers = re.findall(r"nameserver\[\d+\]\s*:\s*(\S+)", block)
            if servers:
                return list(dict.fromkeys(servers)), "scutil --dns"
    if IS_WIN:
        out = run(["ipconfig", "/all"])
        if out:
            sect = _win_section(out, iface)
            servers = _win_multi(sect, "DNS Servers")
            return servers, "ipconfig /all"
    return servers, "unavailable"


def _is_ip(s: str) -> bool:
    try:
        ipaddress.ip_address(s.split("%")[0])
        return True
    except ValueError:
        return False


# --- DHCP server ----------------------------------------------------------

def dhcp_info(iface: str | None) -> dict:
    """Returns {'server', 'lease_s', 'source'} where known."""
    if not iface:
        return {}
    if IS_LINUX:
        out = run(["nmcli", "-t", "-f", "DHCP4", "device", "show", iface])
        if out:
            m = re.search(r"dhcp_server_identifier\s*=\s*(\S+)", out)
            lease = re.search(r"dhcp_lease_time\s*=\s*(\d+)", out)
            if m:
                return {"server": m.group(1), "lease_s": int(lease.group(1)) if lease else None, "source": "nmcli"}
        try:
            idx = open(f"/sys/class/net/{iface}/ifindex").read().strip()
            with open(f"/run/systemd/netif/leases/{idx}") as fh:
                d = dict(l.strip().split("=", 1) for l in fh if "=" in l)
            if d.get("SERVER_ADDRESS"):
                return {"server": d["SERVER_ADDRESS"], "lease_s": int(d["LIFETIME"]) if d.get("LIFETIME", "").isdigit() else None,
                        "source": "systemd-networkd lease"}
        except (OSError, ValueError):
            pass
        for d in ("/var/lib/dhcp", "/var/lib/dhclient", "/var/lib/NetworkManager"):
            try:
                for name in sorted(os.listdir(d)):
                    if iface in name and name.endswith((".lease", ".leases")):
                        text = open(os.path.join(d, name)).read()
                        found = re.findall(r"dhcp-server-identifier\s+([\d.]+)", text)
                        if found:
                            return {"server": found[-1], "lease_s": None, "source": f"{d}/{name}"}
            except OSError:
                continue
    if IS_MAC:
        out = run(["ipconfig", "getpacket", iface])
        if out:
            m = re.search(r"server_identifier \(ip\):\s*(\S+)", out)
            lease = re.search(r"lease_time \(uint32\):\s*(0x[0-9a-f]+|\d+)", out)
            if m:
                return {"server": m.group(1), "lease_s": int(lease.group(1), 0) if lease else None,
                        "source": "ipconfig getpacket"}
    if IS_WIN:
        out = run(["ipconfig", "/all"])
        if out:
            sect = _win_section(out, iface)
            server = _win_one(sect, "DHCP Server")
            if server:
                return {"server": server, "lease_s": None, "source": "ipconfig /all"}
    return {}


def _win_section(text: str, iface: str | None) -> str:
    if not iface:
        return text
    blocks = re.split(r"\r?\n(?=\S)", text)
    for i, b in enumerate(blocks):
        if iface.lower() in b.lower():
            return "\n".join(blocks[i:i + 2])
    return text


def _win_one(text: str, key: str) -> str | None:
    m = re.search(rf"{key}[ .]*:\s*(\S+)", text)
    return m.group(1) if m else None


def _win_multi(text: str, key: str) -> list[str]:
    m = re.search(rf"{key}[ .]*:\s*(\S+)((?:\r?\n\s{{20,}}\S+)*)", text)
    if not m:
        return []
    vals = [m.group(1)] + m.group(2).split()
    return [v for v in vals if _is_ip(v)]


# --- interface type -------------------------------------------------------

def iface_type(iface: str) -> tuple[str | None, str]:
    if IS_LINUX:
        if os.path.isdir(f"/sys/class/net/{iface}/wireless") or os.path.isdir(f"/sys/class/net/{iface}/phy80211"):
            return "wifi", "/sys/class/net"
        if os.path.exists(f"/sys/class/net/{iface}/device"):
            return "ethernet", "/sys/class/net"
        if iface.startswith(("tun", "wg", "tap", "ppp")):
            return "vpn", "interface name"
        return "virtual", "/sys/class/net (no physical device)"
    if IS_MAC:
        out = run(["networksetup", "-listallhardwareports"])
        if out:
            for block in out.split("\n\n"):
                if f"Device: {iface}\n" in block + "\n":
                    port = re.search(r"Hardware Port:\s*(.+)", block)
                    if port:
                        name = port.group(1).lower()
                        if "wi-fi" in name or "airport" in name:
                            return "wifi", "networksetup"
                        if "ethernet" in name or "lan" in name or "thunderbolt" in name:
                            return "ethernet", "networksetup"
                        return name, "networksetup"
        if iface.startswith("utun"):
            return "vpn", "interface name"
    if IS_WIN:
        out = run(["netsh", "wlan", "show", "interfaces"])
        if out and re.search(rf"Name\s*:\s*{re.escape(iface)}\s*$", out, re.M):
            return "wifi", "netsh wlan"
        low = iface.lower()
        if "wi-fi" in low or "wireless" in low or "wlan" in low:
            return "wifi", "interface name"
        if "ethernet" in low:
            return "ethernet", "interface name"
    return None, "unknown"


def collect() -> dict:
    """Interface, addressing, gateway, DNS, DHCP. Everything wrapped in Facts."""
    route_iface, gateway, gw_src = default_gateway()
    src_ip = _route_source_ip()
    iface = route_iface or _iface_for_ip(src_ip)
    out: dict = {"_iface": iface, "_gateway": gateway}
    if not iface:
        note = "No default route. The computer does not appear to be connected to a network."
        out["interface"] = {k: F.unavailable(note) for k in
                            ("name", "type", "mac", "ipv4", "netmask", "cidr", "ipv6", "mtu", "link_speed_mbps")}
        out["gateway"] = F.unavailable(note)
        out["dns_servers"] = F.unavailable(note)
        out["dhcp_server"] = F.unavailable(note)
        return out

    addrs = psutil.net_if_addrs().get(iface, [])
    stats = psutil.net_if_stats().get(iface)
    mac = ipv4 = mask = None
    ipv6: list[str] = []
    for a in addrs:
        if a.family == socket.AF_INET and not ipv4:
            ipv4, mask = a.address, a.netmask
        elif a.family == socket.AF_INET6:
            ipv6.append(a.address.split("%")[0])
        elif a.family == psutil.AF_LINK:
            mac = norm_mac(a.address)
    if src_ip and ipv4 != src_ip and any(a.address == src_ip for a in addrs):
        ipv4 = src_ip
        mask = next(a.netmask for a in addrs if a.address == src_ip)
    cidr = None
    if ipv4 and mask:
        try:
            cidr = str(ipaddress.ip_interface(f"{ipv4}/{mask}").network)
        except ValueError:
            pass
    t, t_src = iface_type(iface)
    speed = stats.speed if stats and stats.speed else None
    out["_ipv4"], out["_cidr"], out["_mac"], out["_type"] = ipv4, cidr, mac, t
    out["interface"] = {
        "name": F.measured(iface, gw_src if route_iface else "source-address lookup"),
        "type": F.measured(t, t_src) if t else F.unavailable("Interface type could not be determined"),
        "mac": F.measured(mac, "psutil"),
        "ipv4": F.measured(ipv4, "psutil"),
        "netmask": F.measured(mask, "psutil"),
        "cidr": F.measured(cidr, "computed from address and netmask"),
        "ipv6": F.measured(ipv6, "psutil") if ipv6 else F.unavailable("No IPv6 address on this interface"),
        "mtu": F.measured(stats.mtu if stats else None, "psutil"),
        "link_speed_mbps": (F.measured(speed, "psutil (driver-reported)") if speed and t != "wifi" else
                            F.unavailable("For Wi-Fi the negotiated rate is shown under Wi-Fi (tx rate)." if t == "wifi"
                                          else "Driver does not report link speed")),
    }
    out["gateway"] = F.measured(gateway, gw_src) if gateway else F.unavailable("No IPv4 default gateway found")
    gw6 = ipv6_gateway(iface)
    out["gateway_v6"] = F.measured(gw6, "routing table") if gw6 else F.unavailable("No IPv6 default route")
    servers, dns_src = dns_servers(iface)
    note = None
    if any(s.startswith("127.") for s in servers):
        note = "A local stub resolver is in use; upstream servers are managed by the OS."
    out["dns_servers"] = F.measured(servers, dns_src, note) if servers else F.unavailable("No DNS servers found")
    dh = dhcp_info(iface)
    out["dhcp_server"] = (F.measured(dh["server"], dh["source"]) if dh.get("server") else
                          F.unavailable("DHCP lease details are not exposed on this system (or the address is static)."))
    out["dhcp_lease_s"] = F.measured(dh.get("lease_s"), dh.get("source", "")) if dh.get("lease_s") else F.unavailable("Lease time not exposed")
    return out
