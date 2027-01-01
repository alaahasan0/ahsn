#!/usr/bin/env python3
"""NetIntel device agent: install only on devices you own or administer.

Reports to your NetIntel server every 15 s:
  - system info (OS, hostname, model, uptime, CPU, memory, network interface totals)
  - top processes by CPU/memory
  - established network connections with the owning process
  - per-application bandwidth where the OS can provide it
    (macOS: `nettop`; Linux: `nethogs` if installed and run as root; Windows: not available)

It never reads window titles, screen contents, browser tabs, files, keystrokes,
passwords or message contents. Stop it at any time with Ctrl+C; revoke it from
the dashboard (Settings → Agents).

Usage:
    pip install psutil
    python3 netintel_agent.py --server http://192.168.1.20:8640 --token <token from the dashboard>
"""

from __future__ import annotations

import argparse
import json
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

try:
    import psutil
except ImportError:
    sys.exit("The agent needs psutil: pip install psutil")

VERSION = "0.1.0"


def system_info(prev_net):
    vm = psutil.virtual_memory()
    macs, ips = [], []
    for name, addrs in psutil.net_if_addrs().items():
        for a in addrs:
            if a.family == psutil.AF_LINK and a.address and a.address not in ("00:00:00:00:00:00", ""):
                macs.append(a.address.replace("-", ":").lower())
            elif a.family == socket.AF_INET and not a.address.startswith("127."):
                ips.append(a.address)
    io = psutil.net_io_counters()
    now = time.time()
    net = {"rx_bytes": io.bytes_recv, "tx_bytes": io.bytes_sent, "rx_bps": None, "tx_bps": None}
    if prev_net:
        dt = now - prev_net[0]
        if dt > 0:
            net["rx_bps"] = max(0, io.bytes_recv - prev_net[1]) * 8 / dt
            net["tx_bps"] = max(0, io.bytes_sent - prev_net[2]) * 8 / dt
    osname = {"Darwin": "macOS " + platform.mac_ver()[0]}.get(platform.system(), f"{platform.system()} {platform.release()}")
    model = None
    if platform.system() == "Darwin":
        try:
            model = subprocess.run(["sysctl", "-n", "hw.model"], capture_output=True, text=True, timeout=3).stdout.strip() or None
        except Exception:
            pass
    return {"hostname": socket.gethostname(), "os": osname, "arch": platform.machine(), "model": model,
            "boot_time": psutil.boot_time(), "cpu_count": psutil.cpu_count(), "macs": macs, "ips": ips,
            "mem_total": vm.total, "net": net, "agent_version": VERSION}, (now, io.bytes_recv, io.bytes_sent)


def processes(limit=40):
    procs = []
    for p in psutil.process_iter(["pid", "name", "username", "cpu_percent", "memory_percent"]):
        try:
            info = p.info
            procs.append({"pid": info["pid"], "name": info["name"], "cpu_pct": round(info["cpu_percent"] or 0, 1),
                          "mem_pct": round(info["memory_percent"] or 0, 2)})
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    procs.sort(key=lambda x: (-x["cpu_pct"], -x["mem_pct"]))
    return procs[:limit]


_ptr = {}


def rname(ip):
    if ip in _ptr:
        return _ptr[ip]
    try:
        socket.setdefaulttimeout(1)
        _ptr[ip] = socket.gethostbyaddr(ip)[0]
    except Exception:
        _ptr[ip] = None
    finally:
        socket.setdefaulttimeout(None)
    return _ptr[ip]


def connections(limit=250):
    try:
        conns = psutil.net_connections(kind="inet")
    except psutil.AccessDenied:
        conns = []
        for p in psutil.process_iter(["pid"]):
            try:
                getc = getattr(p, "net_connections", None) or p.connections
                for c in getc(kind="inet"):
                    conns.append((c, p.pid))
            except (psutil.AccessDenied, psutil.NoSuchProcess):
                continue
        conns = [c for c, _ in conns]
    names = {}
    out = []
    for c in conns:
        if not c.raddr or c.status not in ("ESTABLISHED", "NONE", "SYN_SENT"):
            continue
        if c.raddr.ip.startswith("127.") or c.raddr.ip == "::1":
            continue
        if c.pid and c.pid not in names:
            try:
                names[c.pid] = psutil.Process(c.pid).name()
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                names[c.pid] = None
        out.append({"process": names.get(c.pid), "pid": c.pid, "proto": "tcp" if c.type == socket.SOCK_STREAM else "udp",
                    "raddr": f"{c.raddr.ip}:{c.raddr.port}", "rport": c.raddr.port, "status": c.status})
        if len(out) >= limit:
            break
    for o in out[:80]:  # resolve a bounded number of names per report
        o["rhost"] = rname(o["raddr"].rsplit(":", 1)[0])
    return out


def app_bandwidth():
    if platform.system() == "Darwin" and shutil.which("nettop"):
        try:
            out = subprocess.run(["nettop", "-P", "-L", "1", "-x", "-J", "bytes_in,bytes_out"], capture_output=True, text=True,
                                 timeout=10).stdout
            items = []
            for line in out.splitlines()[1:]:
                parts = line.split(",")
                if len(parts) >= 3:
                    name = re.sub(r"\.\d+$", "", parts[0].strip())
                    try:
                        items.append({"name": name, "rx_bytes": int(parts[1] or 0), "tx_bytes": int(parts[2] or 0)})
                    except ValueError:
                        continue
            items.sort(key=lambda i: -(i["rx_bytes"] + i["tx_bytes"]))
            return {"available": True, "source": "nettop (bytes since process start)", "items": items[:30]}
        except Exception as e:
            return {"available": False, "reason": f"nettop failed: {type(e).__name__}"}
    if platform.system() == "Linux" and shutil.which("nethogs"):
        try:
            out = subprocess.run(["nethogs", "-t", "-c", "2", "-d", "1"], capture_output=True, text=True, timeout=10).stdout
            items = {}
            for line in out.splitlines():
                m = re.match(r"(.+?)/(\d+)/\d+\s+([\d.]+)\s+([\d.]+)$", line.strip())
                if m:
                    name = m.group(1).rsplit("/", 1)[-1]
                    items[name] = {"name": name, "tx_kbps": float(m.group(3)) * 8, "rx_kbps": float(m.group(4)) * 8}
            if items:
                return {"available": True, "source": "nethogs (current rate)", "items": sorted(items.values(), key=lambda i: -(i["rx_kbps"] + i["tx_kbps"]))[:30]}
            return {"available": False, "reason": "nethogs returned no data (it needs root)"}
        except Exception as e:
            return {"available": False, "reason": f"nethogs failed: {type(e).__name__}"}
    return {"available": False, "reason": {"Windows": "Windows has no built-in per-app byte counter accessible without ETW tooling.",
                                           "Linux": "Install nethogs and run the agent as root for per-app bandwidth."}.get(
                                               platform.system(), "Not supported on this OS.")}


def report(prev):
    sysinfo, prev = system_info(prev)
    return {"ts": time.time(), "system": sysinfo, "cpu_pct": psutil.cpu_percent(interval=None),
            "mem": {"pct": psutil.virtual_memory().percent, "used": psutil.virtual_memory().used},
            "processes": processes(), "connections": connections(), "app_bandwidth": app_bandwidth()}, prev


def main():
    ap = argparse.ArgumentParser(description="NetIntel device agent")
    ap.add_argument("--server", required=True, help="e.g. http://192.168.1.20:8640")
    ap.add_argument("--token", required=True)
    ap.add_argument("--interval", type=int, default=15)
    ap.add_argument("--once", action="store_true", help="Send one report and exit")
    args = ap.parse_args()
    url = args.server.rstrip("/") + "/api/agent/report"
    psutil.cpu_percent(interval=None)
    for p in psutil.process_iter():
        try:
            p.cpu_percent(None)
        except Exception:
            pass
    prev = None
    print(f"NetIntel agent {VERSION} reporting to {args.server} every {args.interval}s. Ctrl+C to stop.")
    while True:
        rep, prev = report(prev)
        data = json.dumps(rep).encode()
        req = urllib.request.Request(url, data=data, method="POST", headers={
            "Content-Type": "application/json", "Authorization": f"Bearer {args.token}", "User-Agent": f"netintel-agent/{VERSION}"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                resp = json.loads(r.read() or b"{}")
            print(time.strftime("%H:%M:%S"), "report sent", "(matched device " + resp["device_id"] + ")" if resp.get("device_id") else "")
        except urllib.error.HTTPError as e:
            if e.code == 401:
                sys.exit("The server rejected the token (revoked?). Generate a new one in the dashboard.")
            print(time.strftime("%H:%M:%S"), f"server error {e.code}")
        except Exception as e:
            print(time.strftime("%H:%M:%S"), f"cannot reach server: {type(e).__name__}")
        if args.once:
            return
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
