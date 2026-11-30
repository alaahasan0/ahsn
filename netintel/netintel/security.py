"""Defensive security assessment. Read-only: no exploitation, brute force or credential testing.

Findings are produced only from observed evidence. Checks that cannot run in
this environment are reported as 'unavailable' with the reason.
"""

from __future__ import annotations

import hashlib
import json
import re
import time

from .facts import val
from .util import is_private_ip

WEIGHT = {"critical": 40, "high": 25, "medium": 12, "low": 5, "info": 0}

KNOWN_PUBLIC_DNS = {
    "1.1.1.1": "Cloudflare", "1.0.0.1": "Cloudflare", "1.1.1.2": "Cloudflare (malware filter)", "1.1.1.3": "Cloudflare (family)",
    "8.8.8.8": "Google", "8.8.4.4": "Google", "9.9.9.9": "Quad9", "149.112.112.112": "Quad9",
    "208.67.222.222": "OpenDNS", "208.67.220.220": "OpenDNS", "94.140.14.14": "AdGuard", "94.140.15.15": "AdGuard",
    "76.76.2.0": "Control D", "76.76.10.0": "Control D", "185.228.168.9": "CleanBrowsing",
    "2606:4700:4700::1111": "Cloudflare", "2606:4700:4700::1001": "Cloudflare", "2001:4860:4860::8888": "Google",
    "2001:4860:4860::8844": "Google", "2620:fe::fe": "Quad9",
}

# port → (severity, title, explanation, recommendation)
RISKY_PORTS = {
    23: ("high", "Telnet is open", "Telnet sends everything, including passwords, unencrypted, and is a favourite target of IoT botnets such as Mirai.",
         "Disable Telnet in the device's settings or firmware; use SSH or the vendor app instead. If it cannot be disabled, isolate the device on a guest/IoT network."),
    2323: ("high", "Telnet (alternate port) is open", "An alternate Telnet port, commonly used by IoT firmware and targeted by botnets.",
           "Disable it, update the firmware, or isolate the device."),
    21: ("medium", "FTP is open", "FTP transmits credentials and files in clear text.", "Turn off FTP or switch to SFTP/FTPS."),
    5555: ("high", "Android Debug Bridge (ADB) is open", "Network ADB gives full control of an Android device or TV to anyone on the network who connects.",
           "Disable 'ADB over network' / developer options on the device."),
    34567: ("high", "XMEye/Xiongmai DVR service is open", "This DVR/camera protocol has a long history of authentication bypasses.",
            "Update the firmware, change default passwords in the app, never forward this port, and isolate the device."),
    37777: ("high", "Dahua DVR service is open", "Dahua's proprietary protocol has had serious authentication flaws in older firmware.",
            "Update the firmware and never expose the port to the internet."),
    5900: ("medium", "VNC remote desktop is open", "VNC is often configured with weak or no passwords and may not be encrypted.",
           "Disable screen sharing when not needed, require a strong password, or tunnel it over SSH/VPN."),
    3389: ("medium", "Remote Desktop (RDP) is open", "RDP is a frequent brute-force target; fine on a trusted LAN but dangerous if forwarded.",
           "Disable if unused, enable Network Level Authentication, and never forward it to the internet."),
    445: ("low", "SMB file sharing is open", "Normal for computers and NAS on a home LAN, but SMB worms spread this way if a device is compromised.",
          "Keep the device patched, disable SMBv1, and share only the folders you need."),
    139: ("low", "NetBIOS session service is open", "Legacy Windows file sharing; usually unnecessary on modern systems.", "Disable NetBIOS over TCP/IP if not needed."),
    1883: ("low", "Unencrypted MQTT broker is open", "MQTT on 1883 has no transport encryption; smart-home messages and commands are visible to anyone on the LAN.",
           "Require authentication on the broker and prefer MQTT over TLS (8883)."),
    6379: ("medium", "Redis is open", "Redis often runs without a password and allows arbitrary data access.", "Bind it to localhost or require a password."),
    27017: ("medium", "MongoDB is open", "MongoDB instances without authentication are commonly exposed.", "Enable authentication and bind to localhost."),
    9200: ("medium", "Elasticsearch is open", "Elasticsearch without security exposes all stored data.", "Enable security features or bind to localhost."),
    10000: ("medium", "Webmin is open", "Webmin is a powerful admin panel with a history of critical vulnerabilities.", "Keep it updated or restrict access."),
    1080: ("medium", "SOCKS proxy is open", "An open proxy on a home device is unusual and can indicate malware.", "Check what software is listening and remove it if unexpected."),
    111: ("low", "RPC portmapper is open", "Rarely needed on home devices; has been used for reflection attacks.", "Disable rpcbind if NFS is not used."),
    873: ("low", "rsync is open", "rsync daemons may allow unauthenticated reads.", "Require authentication or disable the daemon."),
    2049: ("low", "NFS is open", "NFS exports can be readable by any device on the network.", "Restrict exports to specific hosts."),
}
SENSITIVE_FORWARD = {21, 22, 23, 80, 139, 445, 554, 3389, 5900, 5555, 8000, 8080, 34567, 37777, 6379, 27017, 9200}


def _fid(*parts) -> str:
    return hashlib.sha1("|".join(str(p) for p in parts).encode()).hexdigest()[:16]


def _finding(check, severity, title, evidence, explanation, recommendation, device=None, key="", category="device"):
    return {"id": _fid(check, device["id"] if device else "", key), "check": check, "severity": severity, "category": category,
            "title": title, "device_id": device["id"] if device else None, "device_name": device.get("_name") if device else None,
            "evidence": evidence, "explanation": explanation, "recommendation": recommendation}


def _ssh_outdated(banner: str) -> str | None:
    m = re.search(r"OpenSSH[_-](\d+)\.(\d+)", banner or "")
    if m and (int(m.group(1)), int(m.group(2))) < (7, 4):
        return f"OpenSSH {m.group(1)}.{m.group(2)}"
    m = re.search(r"dropbear[_-](\d{4})\.(\d+)", banner or "", re.I)
    if m and int(m.group(1)) < 2020:
        return f"Dropbear {m.group(1)}.{m.group(2)}"
    return None


def assess(ctx: dict) -> dict:
    """ctx: devices, net, wifi_scan, router (summary), router_data, mappings, unusual, resolver_egress, settings, active_ok."""
    findings: list[dict] = []
    checks: list[dict] = []
    devices = ctx["devices"]
    net = ctx["net"]
    now = time.time()

    # --- devices: ports -----------------------------------------------------
    scanned = [d for d in devices if d.get("ports_checked")]
    if not scanned:
        checks.append({"id": "ports", "name": "Exposed services on devices", "status": "unavailable",
                       "detail": "No port check has run. Enable active checks in Settings and run a port scan."})
    else:
        bad = 0
        for d in devices:
            cat = val(d.get("category"))
            for p in d.get("ports") or []:
                port = p["port"]
                rule = RISKY_PORTS.get(port)
                if rule:
                    sev, title, expl, rec = rule
                    if port in (445, 139, 548) and cat in ("nas", "computer", "desktop", "laptop"):
                        sev = "info"
                    if port == 3389 and cat in ("desktop", "laptop", "computer"):
                        sev = "low"
                    findings.append(_finding("ports", sev, f"{title} on {d['_name']}", [f"TCP {port} accepted a connection on {d.get('ip')}"]
                                             + ([f"Banner: {p['banner']}"] if p.get("banner") else []), expl, rec, d, key=port))
                    bad += WEIGHT[sev] > 0
                if port in (80, 8080, 8000) and cat in ("camera", "router", "iot", "printer") and not any(x["port"] in (443, 8443) for x in d["ports"]):
                    findings.append(_finding("http_only", "low", f"{d['_name']} offers only an unencrypted web interface",
                                             [f"HTTP on port {port}, no HTTPS port open"],
                                             "Logging into this device's web page sends your password unencrypted across the network.",
                                             "Prefer the vendor app, check for a firmware update that adds HTTPS, and use a strong unique password.", d, key=port))
                old = _ssh_outdated(p.get("banner") or "") if port == 22 else None
                if old:
                    findings.append(_finding("ssh_old", "medium", f"Outdated SSH server on {d['_name']}", [f"Banner: {p['banner']}"],
                                             f"{old} is many years old and has known vulnerabilities.",
                                             "Update the device firmware or operating system.", d, key="ssh"))
        checks.append({"id": "ports", "name": "Exposed services on devices", "status": "warn" if bad else "pass",
                       "detail": f"{len(scanned)} device(s) checked; {bad} risky service(s) found."})

    # --- devices: unknown / new ---------------------------------------------
    unknown = [d for d in devices if not d.get("known") and not d.get("is_self") and not d.get("is_gateway")]
    for d in unknown:
        conf = (d.get("classification") or {}).get("confidence", 0)
        fresh = now - d.get("first_seen", now) < 86400
        if fresh and d.get("online"):
            sev, title = "medium", f"New device joined: {d['_name']}"
        elif conf < 0.4:
            sev, title = "low", f"Unidentified device: {d['_name']}"
        else:
            continue
        ev = [f"IP {d.get('ip')}", f"MAC {d.get('mac') or 'unknown'}",
              f"Vendor: {val(d.get('vendor')) or 'unknown'}", f"First seen {time.strftime('%Y-%m-%d %H:%M', time.localtime(d['first_seen']))}"]
        if d.get("randomized_mac"):
            ev.append("Uses a randomised MAC address (typical of phones and laptops)")
        findings.append(_finding("unknown_device", sev, title, ev,
                                 "Devices you don't recognise could be a neighbour on your Wi-Fi, a guest, or a forgotten gadget. "
                                 + ((d.get("classification") or {}).get("uncertain_reason") or ""),
                                 "Identify it (check the device's name, vendor and when it appeared) and mark it as known. "
                                 "If you cannot account for it, change your Wi-Fi password and use WPA3/WPA2-AES.", d, key="unknown",
                                 category="inventory"))
    checks.append({"id": "inventory", "name": "Unknown devices", "status": "warn" if unknown else "pass",
                   "detail": f"{len(unknown)} device(s) not yet marked as known." if unknown else "No unidentified devices besides this computer and the router."})

    # --- Wi-Fi security -----------------------------------------------------
    wifi = net.get("wifi") or {}
    sec = val(wifi.get("security"))
    ssid = val(wifi.get("ssid"))
    if sec:
        s = sec.upper()
        if s in ("OPEN", "NONE") or s.startswith("OPEN"):
            findings.append(_finding("wifi_sec", "high", "Your Wi-Fi network is open (no password)", [f"Security: {sec}"],
                                     "Anyone nearby can join and see unencrypted traffic.", "Enable WPA3-Personal or WPA2-Personal (AES) on the router.", key="wifi", category="wifi"))
            st = "fail"
        elif "WEP" in s:
            findings.append(_finding("wifi_sec", "critical", "Your Wi-Fi uses WEP", [f"Security: {sec}"],
                                     "WEP can be cracked in minutes.", "Switch to WPA3-Personal or WPA2-Personal (AES) immediately.", key="wifi", category="wifi"))
            st = "fail"
        elif "TKIP" in s or re.search(r"\bWPA\b(?![23])", s) and "WPA2" not in s and "WPA3" not in s:
            findings.append(_finding("wifi_sec", "high", "Your Wi-Fi uses outdated WPA/TKIP encryption", [f"Security: {sec}"],
                                     "WPA (v1) and TKIP are deprecated and weaker than AES.", "Use WPA2-AES (CCMP) or WPA3 only.", key="wifi", category="wifi"))
            st = "fail"
        elif "WPA3" in s or "SAE" in s:
            st = "pass"
        else:
            st = "pass"
            if "WPA2" in s:
                findings.append(_finding("wifi_sec", "info", "Wi-Fi uses WPA2", [f"Security: {sec}"],
                                         "WPA2-AES is still secure with a strong password; WPA3 adds protection against offline password guessing.",
                                         "If all your devices support it, enable WPA3 or WPA2/WPA3 mixed mode.", key="wifi", category="wifi"))
        checks.append({"id": "wifi_sec", "name": "Wi-Fi encryption", "status": st, "detail": f"{ssid or 'Current network'}: {sec}"})
    else:
        checks.append({"id": "wifi_sec", "name": "Wi-Fi encryption", "status": "unavailable",
                       "detail": val(wifi.get("security"), None) or (wifi.get("security") or {}).get("note") or "Not on Wi-Fi or not reported"})
    for w in (ctx.get("router_data") or {}).get("wifi_networks") or []:
        enc = str(w.get("encryption") or w.get("security") or "").lower()
        if enc in ("none", "open", "") and w.get("enabled", True) and w.get("ssid"):
            findings.append(_finding("wifi_sec_router", "high" if not w.get("guest") else "medium", f"Wi-Fi network '{w['ssid']}' has no encryption",
                                     [f"Router reports encryption: {enc or 'none'}"], "Traffic on this network can be read by anyone nearby.",
                                     "Enable WPA2/WPA3 on it, even for a guest network.", key=w["ssid"], category="wifi"))
        if w.get("wps"):
            findings.append(_finding("wps", "low", f"WPS push-button is enabled on '{w.get('ssid')}'", ["Router configuration: wps_pushbutton=1"],
                                     "WPS has a history of weaknesses.", "Disable WPS unless you use it.", key=w.get("ssid"), category="wifi"))

    # --- rogue / evil-twin APs ---------------------------------------------
    scan = ctx.get("wifi_scan") or []
    if not scan:
        checks.append({"id": "rogue_ap", "name": "Rogue / look-alike access points", "status": "unavailable",
                       "detail": "The OS provided no list of nearby networks (or this computer is not on Wi-Fi)."})
    elif ssid:
        twins = [n for n in scan if n.get("ssid") == ssid]
        my_bssid = val(wifi.get("bssid"))
        my_sec = (sec or "").upper()
        flagged = 0
        for n in twins:
            nsec = (n.get("security") or "").upper()
            if my_sec and nsec and ("OPEN" in nsec or nsec in ("NONE", "--")) and "OPEN" not in my_sec:
                flagged += 1
                findings.append(_finding("rogue_ap", "high", f"Open network using your name '{ssid}' nearby",
                                         [f"BSSID {n.get('bssid') or 'hidden'}, channel {n.get('channel')}, security {n.get('security')}"],
                                         "An unencrypted access point with the same name as yours is a classic 'evil twin' used to intercept connections.",
                                         "Make sure your devices don't auto-join open networks with your name; check whether it's a misconfigured extender of yours.",
                                         key=n.get("bssid") or n.get("channel"), category="wifi"))
        others = [n for n in twins if n.get("bssid") and n.get("bssid") != my_bssid]
        from .discovery import oui
        vendors = {oui.lookup(n["bssid"]) for n in others if n.get("bssid")}
        mine = oui.lookup(my_bssid) if my_bssid else None
        if mine and vendors - {mine, None}:
            findings.append(_finding("rogue_ap_vendor", "low", f"Access points named '{ssid}' from different manufacturers",
                                     [f"Your AP: {mine}"] + [f"Other: {v}" for v in sorted(x for x in vendors if x and x != mine)],
                                     "This is often a mesh system or extender you own, but could be a look-alike network.",
                                     "Confirm every access point broadcasting your network name is yours.", key=ssid, category="wifi"))
        checks.append({"id": "rogue_ap", "name": "Rogue / look-alike access points", "status": "warn" if flagged else "pass",
                       "detail": f"{len(scan)} nearby network(s) seen; {len(twins)} share your network name."})

    # --- router -------------------------------------------------------------
    router = ctx.get("router") or {}
    upnp = router.get("upnp") or {}
    mappings = upnp.get("port_mappings") or []
    if upnp.get("available"):
        findings.append(_finding("upnp", "low", "UPnP is enabled on the router", [f"Internet Gateway Device: {(upnp.get('device') or {}).get('friendly_name') or 'answered'}"],
                                 "UPnP lets any device or app on your network open ports to the internet without asking. Convenient for games and calls, "
                                 "but malware can use it too.", "Disable UPnP if you don't need it, or review its port mappings regularly.",
                                 key="upnp", category="router"))
        for m in mappings:
            try:
                ip_ = int(m.get("internal_port") or 0)
            except ValueError:
                ip_ = 0
            sev = "high" if ip_ in SENSITIVE_FORWARD else "medium"
            target = next((d for d in devices if d.get("ip") == m.get("internal_client")), None)
            findings.append(_finding("upnp_map", sev, f"Port {m.get('external_port')}/{m.get('protocol')} is open to the internet via UPnP",
                                     [f"→ {m.get('internal_client')}:{m.get('internal_port')} ({target['_name'] if target else 'unknown device'})",
                                      f"Description: {m.get('description') or 'none'}", f"Enabled: {m.get('enabled')}"],
                                     "Anyone on the internet can reach this service on that device.",
                                     "Remove the mapping if you don't recognise it; for sensitive services use a VPN instead.",
                                     target, key=f"{m.get('external_port')}/{m.get('protocol')}", category="router"))
        checks.append({"id": "upnp", "name": "UPnP and automatic port mappings", "status": "warn",
                       "detail": f"UPnP enabled; {len(mappings)} active mapping(s)."})
    else:
        checks.append({"id": "upnp", "name": "UPnP and automatic port mappings", "status": "pass" if router.get("checked") else "unavailable",
                       "detail": upnp.get("reason") or "Not checked yet"})
    rdata = ctx.get("router_data") or {}
    for pf in rdata.get("port_forwards") or []:
        if not pf.get("enabled", True):
            continue
        try:
            port = int(str(pf.get("internal_port") or pf.get("external_port") or "0").split("-")[0])
        except ValueError:
            port = 0
        findings.append(_finding("port_forward", "high" if port in SENSITIVE_FORWARD else "medium",
                                 f"Port forward {pf.get('external_port')}/{pf.get('proto') or 'tcp'} → {pf.get('internal_client')}",
                                 [f"Rule: {pf.get('name') or 'unnamed'}"], "This service is reachable from the internet.",
                                 "Keep it only if you need it, keep the target patched, and prefer a VPN for remote access.",
                                 key=f"{pf.get('external_port')}{pf.get('proto')}", category="router"))
    det = router.get("detected") or {}
    if val(det.get("admin_url")) and val(det.get("admin_https")) is False:
        findings.append(_finding("router_http", "low", "Router admin page has no HTTPS", [f"{val(det.get('admin_url'))} answered over HTTP only"],
                                 "Your router password is sent unencrypted across your network when you log in.",
                                 "Enable HTTPS administration if the router supports it, and use a long unique admin password.",
                                 key="admin", category="router"))
    fw = det.get("firmware") or {}
    if fw.get("status") == "measured" and "Update available" in (fw.get("note") or ""):
        findings.append(_finding("firmware", "high", "Router firmware update available", [f"Installed: {fw.get('value')}", fw.get("note")],
                                 "Router updates frequently fix actively exploited vulnerabilities.",
                                 "Install the update from the router's admin page or app.", key="fw", category="router"))
        checks.append({"id": "firmware", "name": "Router firmware", "status": "fail", "detail": fw.get("note")})
    elif fw.get("status") == "measured":
        checks.append({"id": "firmware", "name": "Router firmware", "status": "pass" if "no update" in (fw.get("note") or "") else "unavailable",
                       "detail": f"{fw.get('value')}: {fw.get('note')}"})
    else:
        checks.append({"id": "firmware", "name": "Router firmware", "status": "unavailable",
                       "detail": "Firmware version and update status are only verifiable with a router integration (TR-064 reports update availability)."})
    if rdata and not rdata.get("guest_network"):
        iot = [d for d in devices if val(d.get("category")) in ("iot", "camera", "hub", "tv", "streamer", "speaker")]
        if iot:
            findings.append(_finding("segmentation", "info", "Smart devices share the network with your computers",
                                     [f"{len(iot)} smart/IoT device(s) on the main network", "No guest/isolated network configured"],
                                     "If a cheap IoT device is compromised it can reach your laptops and NAS.",
                                     "Create a guest or IoT network and move smart-home devices to it.", key="seg", category="router"))

    # --- DNS ----------------------------------------------------------------
    servers = val(net.get("dns_servers"), []) or []
    gw = val(net.get("gateway"))
    odd = [s for s in servers if not is_private_ip(s) and s not in KNOWN_PUBLIC_DNS and not s.startswith("127.")]
    if odd:
        findings.append(_finding("dns_unusual", "medium", "Unrecognised DNS server configured", [f"DNS servers: {', '.join(servers)}"],
                                 "This is often simply your ISP's resolver. But DNS-hijacking malware and compromised routers redirect lookups to "
                                 "attacker-run servers, so it is worth confirming.",
                                 "Check that these addresses belong to your ISP (or a resolver you chose); otherwise reset the router's DNS settings.",
                                 key=",".join(sorted(odd)), category="dns"))
    checks.append({"id": "dns_servers", "name": "DNS servers", "status": "warn" if odd else ("pass" if servers else "unavailable"),
                   "detail": ", ".join(f"{s}{' (' + KNOWN_PUBLIC_DNS[s] + ')' if s in KNOWN_PUBLIC_DNS else ' (your router)' if s == gw else ''}" for s in servers) or "none found"})
    egress = (ctx.get("resolver_egress") or {}).get("results") or []
    itype = val((net.get("interface") or {}).get("type"))
    if egress:
        detail = "; ".join(f"{e['server']} → resolves via {e.get('egress') or '?'}" for e in egress)
        vpn = itype == "vpn"
        leak = vpn and any(is_private_ip(e["server"]) or e["server"] == gw for e in egress)
        if leak:
            findings.append(_finding("dns_leak", "medium", "Possible DNS leak while a VPN is active", [detail],
                                     "Your traffic goes through a VPN but DNS lookups go to your local router/ISP resolver, revealing the sites you visit.",
                                     "Enable the VPN client's DNS-leak protection or set its DNS servers explicitly.", key="leak", category="dns"))
        checks.append({"id": "dns_leak", "name": "DNS resolver path / leak check", "status": "warn" if leak else "pass", "detail": detail})
    else:
        checks.append({"id": "dns_leak", "name": "DNS resolver path / leak check", "status": "unavailable",
                       "detail": "Needs external lookups (Google's resolver-echo record) enabled in Settings."})

    # --- unusual activity -----------------------------------------------------
    for u in ctx.get("unusual") or []:
        d = next((x for x in devices if x["id"] == u.get("device_id")), None)
        findings.append(_finding("unusual", u.get("severity", "low"), u["text"], [u.get("evidence") or ""],
                                 "Unusual destinations can indicate malware, but also legitimate software; it needs a human look.",
                                 "Check which app is responsible (use the agent on computers you own) and remove it if unexpected.",
                                 d, key=u["text"][:80], category="activity"))
    checks.append({"id": "activity", "name": "Suspicious connections and lookups", "status": "warn" if ctx.get("unusual") else "pass",
                   "detail": f"{len(ctx.get('unusual') or [])} item(s) flagged from this computer's connections and the DNS log."})

    # --- NAT notes ------------------------------------------------------------
    nat = net.get("nat") or {}
    if val(nat.get("double_nat")) is True:
        findings.append(_finding("double_nat", "info", "Double NAT detected", [nat["double_nat"].get("note") or ""],
                                 "Two routers are doing NAT. Not a security problem, but it breaks port forwarding and can hurt gaming and calls.",
                                 "Put the ISP modem in bridge mode, or your own router in access-point mode.", key="dn", category="network"))

    return score(findings, checks, devices)


def score(findings: list[dict], checks: list[dict], devices: list[dict]) -> dict:
    by_dev: dict[str, list[dict]] = {}
    for f in findings:
        if f.get("device_id"):
            by_dev.setdefault(f["device_id"], []).append(f)
    dev_scores = []
    for d in devices:
        fs = by_dev.get(d["id"], [])
        s = max(0, 100 - sum(WEIGHT[f["severity"]] for f in fs))
        lvl = "low" if s >= 85 else "medium" if s >= 65 else "high" if s >= 40 else "critical"
        dev_scores.append({"id": d["id"], "name": d.get("_name"), "score": s, "level": lvl, "finding_ids": [f["id"] for f in fs]})
    weights = sorted((WEIGHT[f["severity"]] for f in findings if f.get("status") != "acknowledged"), reverse=True)
    penalty = sum(w * (0.85 ** i) for i, w in enumerate(weights))
    total = int(max(0, round(100 - min(100, penalty))))
    grade = "A" if total >= 90 else "B" if total >= 80 else "C" if total >= 70 else "D" if total >= 60 else "F"
    order = list(WEIGHT)
    findings.sort(key=lambda f: (order.index(f["severity"]), f["title"]))
    n = len([f for f in findings if f["severity"] != "info"])
    summary = (f"{n} issue(s) to review" if n else "No issues found in the checks that could run") + \
        f"; {len([c for c in checks if c['status'] == 'unavailable'])} check(s) could not run in this environment."
    return {"score": total, "grade": grade, "summary": summary, "findings": findings, "devices": dev_scores, "checks": checks}


class SecurityStore:
    """Persists findings across runs, records new ones as security events."""

    def __init__(self, db, bus=None):
        self.db = db
        self.bus = bus
        self.last: dict | None = None

    def apply(self, result: dict) -> dict:
        now = time.time()
        existing = {r["id"]: r for r in self.db.all("SELECT id, status, first_seen FROM findings WHERE resolved_ts IS NULL")}
        current = set()
        for f in result["findings"]:
            current.add(f["id"])
            prev = existing.get(f["id"])
            if prev:
                f["first_seen"] = prev["first_seen"]
                f["status"] = prev["status"]
                self.db.execute("UPDATE findings SET data=?, last_seen=? WHERE id=?", (json.dumps(f), now, f["id"]))
            else:
                f["first_seen"] = now
                f["status"] = "open"
                self.db.execute("INSERT OR REPLACE INTO findings(id,data,first_seen,last_seen,status,resolved_ts) VALUES(?,?,?,?,?,NULL)",
                                (f["id"], json.dumps(f), now, now, "open"))
                if f["severity"] != "info":
                    self.db.execute("INSERT INTO security_events(ts,severity,title,device_id,finding_id,kind) VALUES(?,?,?,?,?,?)",
                                    (now, f["severity"], f["title"], f.get("device_id"), f["id"], "new"))
                    if self.bus:
                        self.bus("alert", {**f, "ts": now})
            f["last_seen"] = now
        for fid in set(existing) - current:
            self.db.execute("UPDATE findings SET resolved_ts=? WHERE id=?", (now, fid))
            self.db.execute("INSERT INTO security_events(ts,severity,title,device_id,finding_id,kind) "
                            "SELECT ?, 'info', 'Resolved: ' || json_extract(data,'$.title'), json_extract(data,'$.device_id'), id, 'resolved' "
                            "FROM findings WHERE id=?", (now, fid))
        # re-score with acknowledgements applied
        result = score(result["findings"], result["checks"], [{"id": d["id"], "_name": d["name"]} for d in result["devices"]])
        result["last_run"] = now
        self.last = result
        return result

    def acknowledge(self, fid: str) -> bool:
        cur = self.db.execute("UPDATE findings SET status='acknowledged' WHERE id=?", (fid,))
        if self.last:
            for f in self.last["findings"]:
                if f["id"] == fid:
                    f["status"] = "acknowledged"
            self.last.update({k: v for k, v in score(self.last["findings"], self.last["checks"],
                                                    [{"id": d["id"], "_name": d["name"]} for d in self.last["devices"]]).items()
                              if k != "last_run"})
        return cur.rowcount > 0
