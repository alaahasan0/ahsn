"""Passive device discovery from the OS neighbour caches (ARP for IPv4, NDP for IPv6).

Reading these tables sends nothing on the network. They only contain devices this
computer has recently exchanged packets with (or seen broadcast), so a discovery
scan (with consent) fills them more completely.
"""

from __future__ import annotations

import re

from ..util import IS_LINUX, IS_MAC, IS_WIN, is_multicast_mac, norm_mac, run

IPV4 = r"(\d{1,3}(?:\.\d{1,3}){3})"


def arp_table() -> tuple[list[dict], str]:
    entries: list[dict] = []
    src = "unavailable"
    if IS_LINUX:
        out = run(["ip", "neigh", "show"])
        if out is not None:
            src = "ip neigh"
            for line in out.splitlines():
                m = re.match(r"(\S+) dev (\S+)(?: lladdr (\S+))?.*?(\w+)$", line)
                if not m:
                    continue
                ip, dev, mac, state = m.groups()
                if state in ("FAILED", "INCOMPLETE") or not mac:
                    continue
                entries.append({"ip": ip, "mac": norm_mac(mac), "iface": dev, "state": state.lower(),
                                "v6": ":" in ip})
        else:
            try:
                with open("/proc/net/arp") as fh:
                    next(fh)
                    src = "/proc/net/arp"
                    for line in fh:
                        p = line.split()
                        if len(p) >= 6 and p[2] != "0x0":
                            entries.append({"ip": p[0], "mac": norm_mac(p[3]), "iface": p[5], "state": "reachable",
                                            "v6": False})
            except (OSError, StopIteration):
                pass
    elif IS_MAC:
        out = run(["arp", "-an"])
        if out is not None:
            src = "arp -an"
            for line in out.splitlines():
                m = re.search(rf"\({IPV4}\) at (\S+) on (\S+)", line)
                if m and "incomplete" not in m.group(2):
                    entries.append({"ip": m.group(1), "mac": norm_mac(m.group(2)), "iface": m.group(3),
                                    "state": "permanent" if "permanent" in line else "reachable", "v6": False})
        out6 = run(["ndp", "-an"])
        if out6:
            for line in out6.splitlines()[1:]:
                p = line.split()
                if len(p) >= 3 and norm_mac(p[1]):
                    entries.append({"ip": p[0].split("%")[0], "mac": norm_mac(p[1]), "iface": p[2], "state": "reachable",
                                    "v6": True})
    elif IS_WIN:
        out = run(["arp", "-a"])
        if out is not None:
            src = "arp -a"
            for line in out.splitlines():
                m = re.match(rf"\s*{IPV4}\s+([0-9a-fA-F-]{{17}})\s+(\w+)", line)
                if m:
                    entries.append({"ip": m.group(1), "mac": norm_mac(m.group(2)), "iface": None,
                                    "state": m.group(3).lower(), "v6": False})
    clean = []
    for e in entries:
        if not e["mac"] or is_multicast_mac(e["mac"]):
            continue
        if not e["v6"]:
            last = int(e["ip"].split(".")[-1]) if e["ip"].count(".") == 3 else 0
            if last == 255 or e["ip"].startswith(("224.", "239.", "255.")):
                continue
        clean.append(e)
    return clean, src
