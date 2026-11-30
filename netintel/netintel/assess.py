"""`python -m netintel assess`: the read-only environment assessment, as a Markdown report.

By default it only reads local state and uses standard discovery (ARP table,
mDNS, SSDP) plus the external lookups listed in the README. Active scanning
(subnet sweep + port check) runs only with --active, and the speed test only
with --speedtest.
"""

from __future__ import annotations

import statistics
import sys
import time
from datetime import datetime
from pathlib import Path

from . import facts as F
from .core import Engine
from .db import data_dir
from .discovery import mdns
from .monitor import Pinger, jitter


def _f(fact, unit: str = "") -> str:
    if not isinstance(fact, dict) or "status" not in fact:
        return "n/a" if fact is None else str(fact)
    if fact["status"] == "unavailable":
        return f"*unavailable*: {fact.get('note') or ''}".strip()
    v = fact["value"]
    if isinstance(v, list):
        v = ", ".join(map(str, v))
    if isinstance(v, bool):
        v = "yes" if v else "no"
    s = f"{v}{unit}"
    if fact["status"] == "inferred":
        s += " *(inferred" + (f": {fact['note']}" if fact.get("note") else "") + ")*"
    return s


def _say(msg: str) -> None:
    print(f"  · {msg}", file=sys.stderr, flush=True)


def run(active: bool = False, speed: bool = False, external: bool = True, out: str | None = None, db_path=None) -> str:
    eng = Engine(db_path)
    eng.settings.update({"consent_external_lookups": external})
    if active:
        eng.settings.update({"consent_active_scan": True})
    L: list[str] = []
    add = L.append
    _say("Reading interface, gateway, DNS, DHCP and Wi-Fi details")
    eng.refresh_network(with_internet=True)
    net = eng.network_view()
    _say("Discovering devices (ARP table, mDNS, SSDP)" + (" with subnet sweep" if active else ""))
    eng.discover(None, active=active)
    if active:
        _say("Checking well-known ports on discovered devices")
        eng.port_scan(None)
    _say("Querying router via UPnP (if enabled)")
    eng.router.refresh(eng.net.get("_gateway"), eng.net.get("_ipv4"), active)
    _say("Measuring latency, jitter and loss")
    p = Pinger()
    target = eng.settings.get("ping_target")
    rtts = [r for r in (p.ping(target) for _ in range(20)) if r is not None]
    gw = eng.net.get("_gateway")
    gw_rtts = [r for r in (p.ping(gw, 1.0) for _ in range(5)) if r is not None] if gw else []
    eng.monitor.latest.update(latency_internet_ms=statistics.median(rtts) if rtts else None,
                              latency_gateway_ms=statistics.median(gw_rtts) if gw_rtts else None,
                              jitter_ms=jitter(rtts), loss_pct=100 * (1 - len(rtts) / 20), internet_up=bool(rtts) or None)
    st = None
    if speed:
        _say("Running speed test (about 25 s)")
        try:
            st = eng.run_speedtest(lambda f, m: None)
        except Exception as e:
            st = {"error": str(e)}
    _say("Running the security assessment")
    sec = eng.run_security()
    diag = eng.current_diagnosis()
    _say("Inspecting operating system, tools and permissions")
    caps = eng.capabilities()

    plat = caps["platform"]
    iface = net["interface"]
    wifi = net.get("wifi") or {}
    pub = net.get("public") or {}
    conn = net.get("connectivity") or {}
    nat = net.get("nat") or {}

    add(f"# Home network assessment: {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    add("")
    add(f"Run on **{plat['hostname']}** ({plat['os']} {plat['os_version']}, {plat['arch']}, Python {plat['python']}, "
        f"{'administrator' if plat['privileged'] else 'standard user'}). Mode: "
        f"{'active (sweep + port check, you consented with --active)' if active else 'passive (no scanning)'}, "
        f"external lookups {'on' if external else 'off'}.")
    add("")
    add("Legend: values are measured unless marked *(inferred)*; *unavailable* items say why.")
    add("")
    add("## 0. Environment and capabilities")
    add("")
    add("| Method | Level | Available | Detail |")
    add("|---|---|---|---|")
    for m in caps["methods"]:
        add(f"| {m['name']} | {m['level']} | {'yes' if m['available'] else 'no'} | {m['detail']}"
            + (f" (needs: {m['requires']})" if m['requires'] and not m['available'] else "") + " |")
    missing = [t for t in caps["tools"] if not t["available"]]
    if missing:
        add("")
        add("Tools not found (optional): " + ", ".join(f"`{t['name']}` ({t['purpose']})" for t in missing))
    if not mdns.HAVE_ZEROCONF:
        add("")
        add("`zeroconf` is not installed, so mDNS discovery was skipped: `pip install zeroconf`.")

    add("")
    add("## 1. Network configuration")
    add("")
    rows = [("Interface", _f(iface["name"])), ("Type", _f(iface["type"])), ("MAC", _f(iface["mac"])),
            ("IPv4", _f(iface["ipv4"])), ("Subnet mask", _f(iface["netmask"])), ("Subnet", _f(iface["cidr"])),
            ("IPv6", _f(iface["ipv6"])), ("MTU", _f(iface["mtu"])), ("Wired link speed", _f(iface["link_speed_mbps"], " Mbps")),
            ("Default gateway", _f(net.get("gateway"))), ("IPv6 gateway", _f(net.get("gateway_v6"))),
            ("DNS servers", _f(net.get("dns_servers"))), ("DHCP server", _f(net.get("dhcp_server"))),
            ("DHCP lease", _f(net.get("dhcp_lease_s"), " s")),
            ("Router vendor", _f(net["router"]["vendor"])), ("Router model", _f(net["router"]["model"])),
            ("Wi-Fi SSID", _f(wifi.get("ssid"))), ("BSSID", _f(wifi.get("bssid"))), ("Band", _f(wifi.get("band"))),
            ("Channel", _f(wifi.get("channel"))), ("Channel width", _f(wifi.get("channel_width"))),
            ("Signal (RSSI)", _f(wifi.get("rssi_dbm"), " dBm")), ("Noise", _f(wifi.get("noise_dbm"), " dBm")),
            ("SNR", _f(wifi.get("snr_db"), " dB")), ("Signal quality", _f(wifi.get("signal_pct"), " %")),
            ("PHY mode", _f(wifi.get("phy_mode"))), ("Wi-Fi generation", _f(wifi.get("generation"))),
            ("Negotiated Wi-Fi rate (tx)", _f(wifi.get("tx_rate_mbps"), " Mbps")), ("Rx rate", _f(wifi.get("rx_rate_mbps"), " Mbps")),
            ("Wi-Fi security", _f(wifi.get("security"))),
            ("Internet reachable", _f(conn.get("internet"))), ("IPv6 internet", _f(conn.get("ipv6_internet"))),
            ("DNS working", _f(conn.get("dns_working"))), ("Public IP", _f(pub.get("ip"))), ("ISP", _f(pub.get("isp"))),
            ("ASN", _f(pub.get("asn"))), ("Location", _f(pub.get("location"))), ("NAT behaviour", _f(nat.get("type"))),
            ("Carrier-grade NAT", _f(nat.get("cgnat"))), ("Double NAT", _f(nat.get("double_nat")))]
    add("| Item | Value |")
    add("|---|---|")
    for k, v in rows:
        add(f"| {k} | {v.replace('|', '/')} |")
    add("")
    add("Negotiated Wi-Fi rate is the radio link between this computer and the access point; it is not internet throughput "
        "(real Wi-Fi throughput is typically 50–70% of it). Internet throughput is measured by the speed test below.")

    add("")
    add("## 2. Discoverable devices")
    add("")
    devs = sorted(eng.inv.snapshot(), key=lambda d: tuple(int(x) if x.isdigit() else 999 for x in (d.get("ip") or "999").split(".")))
    online = [d for d in devs if d.get("online")]
    add(f"{len(online)} device(s) online now, found via {', '.join(eng.methods_used) or 'nothing'}"
        + ("" if active else ". Passive discovery only lists devices this computer has recently talked to or that "
           "announce themselves. Run with `--active` (after reading what it does) for a complete sweep") + ".")
    add("")
    add("| Name | IP | MAC | Vendor | Category | Confidence | OS | Ports |")
    add("|---|---|---|---|---|---|---|---|")
    for d in online:
        add(f"| {eng.inv.display_name(d)}{' (this computer)' if d.get('is_self') else ''}{' (gateway)' if d.get('is_gateway') and 'gateway' not in eng.inv.display_name(d) else ''} | "
            f"{d.get('ip') or ''} | {d.get('mac') or ''}{' (random)' if d.get('randomized_mac') else ''} | "
            f"{F.val(d.get('vendor')) or '-'} | {F.val(d.get('category'))} | {int((d.get('classification') or {}).get('confidence', 0) * 100)}% | "
            f"{F.val(d.get('os')) or '-'} | {' '.join(str(p['port']) for p in d.get('ports') or []) or ('-' if d.get('ports_checked') else 'not checked')} |")

    add("")
    add("## 3. Internet speed")
    add("")
    live = eng.monitor.latest
    add(f"- Latency to {target}: {live['latency_internet_ms']:.1f} ms (median of 20)" if live.get("latency_internet_ms") else
        f"- Latency to {target}: no replies")
    add(f"- Latency to gateway: {live['latency_gateway_ms']:.1f} ms" if live.get("latency_gateway_ms") else "- Latency to gateway: no replies "
        "(many routers ignore probes)")
    if p.method == "tcp connect":
        add("- Note: ICMP was not available, so latency is TCP connection time. Behind a transparent proxy or firewall that "
            "answers connections itself, this can read far lower than the real path.")
    add(f"- Jitter: {live['jitter_ms']:.1f} ms; loss: {live['loss_pct']:.0f}% (probe method: {p.method or 'none worked'})"
        if live.get("jitter_ms") is not None else f"- Jitter/loss: not enough replies (probe method: {p.method or 'none worked'})")
    if st and not st.get("error"):
        add(f"- **Download {st['download_mbps']:.1f} Mbps, upload {st['upload_mbps']:.1f} Mbps** "
            f"(Cloudflare {st['server'].get('colo') or ''} {st['server'].get('city') or ''}, {st.get('streams')} streams)")
        add(f"- Idle latency {st['idle_latency_ms']} ms, jitter {st['idle_jitter_ms']} ms; loaded latency "
            f"{st['loaded_latency_down_ms']} ms (download) / {st['loaded_latency_up_ms']} ms (upload); packet loss "
            f"{st['packet_loss_pct']}% ({st['loss_method']})")
    elif st:
        add(f"- Speed test failed: {st['error']}")
    else:
        add("- Speed test not run (add `--speedtest`).")
    add("")
    add(f"**Diagnosis:** {diag['summary']}")
    for r in diag["reasons"]:
        add(f"- {r}")
    add("")
    add("| Layer | Status | Measurement | Notes |")
    add("|---|---|---|---|")
    for l in diag["layers"]:
        add(f"| {l['layer']} | {l['status']} | {l['metric']} | {l['detail']} |")

    add("")
    add("## 4. Most interesting information per device")
    add("")
    for d in online:
        bits = []
        model = F.val(d.get("model"))
        if model:
            bits.append(f"model {model}")
        svcs = sorted({s.get("type") for s in d.get("services") or [] if s.get("type") and s.get("source") == "mdns"})
        if svcs:
            bits.append("advertises " + ", ".join(svcs[:6]))
        upnp = [s for s in d.get("services") or [] if s.get("source") == "upnp" and (s.get("detail") or {}).get("manufacturer")]
        if upnp:
            u = upnp[0]["detail"]
            bits.append(f"UPnP: {u.get('manufacturer')} {u.get('model_name') or ''}".strip())
        if d.get("ports"):
            bits.append("open: " + ", ".join(f"{p['port']}/{p['service']}" + (f" [{p['banner']}]" if p.get("banner") else "") for p in d["ports"][:6]))
        ev = (d.get("classification") or {}).get("evidence") or []
        add(f"- **{eng.inv.display_name(d)}** ({d.get('ip')}): {'; '.join(bits) or 'no services advertised'}. "
            f"Evidence: {'; '.join(ev[:4]) or 'none'}."
            + (f" *{d['classification']['uncertain_reason']}*" if (d.get("classification") or {}).get("uncertain_reason") else ""))

    add("")
    add("## Security snapshot")
    add("")
    add(f"Score **{sec['score']} ({sec['grade']})**: {sec['summary']}")
    for f in sec["findings"][:25]:
        add(f"- **[{f['severity']}] {f['title']}**: {f['recommendation']} _Evidence: {'; '.join(e for e in f['evidence'] if e)}_")
    add("")
    add("| Check | Status | Detail |")
    add("|---|---|---|")
    for c in sec["checks"]:
        add(f"| {c['name']} | {c['status']} | {c['detail']} |")

    add("")
    add("## 5. What router access would add")
    add("")
    rs = eng.router.summary(eng.net.get("_gateway"), None, active)
    up = rs["upnp"]
    if up["available"]:
        w = up.get("wan") or {}
        add(f"UPnP IGD answered (no login needed): {(up.get('device') or {}).get('friendly_name')}; WAN IP {w.get('external_ip')}, "
            f"status {w.get('connection_status')}, uptime {w.get('uptime_s')} s, {len(up.get('port_mappings') or [])} port mapping(s).")
    else:
        add(f"UPnP IGD: {up.get('reason')}")
    add("")
    for k, v in rs["data"].items():
        add(f"- {k.replace('_', ' ')}: {_f(v) if v.get('status') != 'measured' else 'available'}")
    add("")
    for l in rs["limitations"]:
        add(f"- {l}")
    add("")
    add("Alternatives:")
    for a in rs["alternatives"]:
        add(f"- {a}")

    add("")
    add("## 6. What needs an agent on the device")
    add("")
    for x in caps["levels"]["agent"]:
        add(f"- {x}")
    add("")
    add("Never available from the network alone:")
    for x in caps["levels"]["network"]["unavailable"]:
        add(f"- {x}")

    add("")
    add("## 7. Recommended architecture for this machine")
    add("")
    rec = ["Run `python -m netintel serve` here (FastAPI + SQLite + WebSocket; dashboard at http://127.0.0.1:8640)."]
    if not plat["privileged"]:
        rec.append("Running as a standard user works; administrator rights add: all processes' connections, DNS logger on port 53.")
    if not up["available"] and not rs["integrations"][0]["connected"]:
        rec.append("Your router exposes nothing without login: if it supports TR-064 or is OpenWrt, connect it in Router Intelligence.")
    rec.append("Enable the DNS logger and point your router's DHCP DNS at this computer for per-device activity (optional).")
    rec.append("Install `agent/netintel_agent.py` on computers you own for app-level activity and bandwidth.")
    if not mdns.HAVE_ZEROCONF:
        rec.append("Install `zeroconf` for Bonjour/mDNS discovery.")
    if not active:
        rec.append("Allow active scans in Settings when you want a complete device list and the exposed-services check.")
    for r in rec:
        add(f"- {r}")
    report = "\n".join(L) + "\n"
    path = Path(out) if out else data_dir() / f"assessment-{datetime.now().strftime('%Y%m%d-%H%M')}.md"
    path.write_text(report, encoding="utf-8")
    _say(f"Report saved to {path}")
    eng.stop()
    return report
