"""HTTP API + WebSocket + static dashboard."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import secrets
import time
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import __version__, exports
from . import facts as F
from .core import Engine
from .db import data_dir
from .discovery import oui
from .history import history
from .settings import DEFAULTS

WEB = Path(__file__).resolve().parent.parent / "web"
RAND = os.urandom(1 << 20)


def _access_key() -> str:
    p = data_dir() / "access_key"
    if p.exists():
        return p.read_text().strip()
    key = secrets.token_urlsafe(18)
    p.write_text(key)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return key


def _is_loopback(host: str | None) -> bool:
    try:
        return ipaddress.ip_address((host or "").split("%")[0]).is_loopback
    except ValueError:
        return False


def create_app(engine: Engine, port: int) -> FastAPI:
    app = FastAPI(title="NetIntel", version=__version__, docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")
    key = _access_key()
    app.state.access_key = key
    app.state.listening_lan = False

    # --- request guard -------------------------------------------------------
    @app.middleware("http")
    async def guard(request: Request, call_next):
        host_hdr = (request.headers.get("host") or "").lower()
        hostname = host_hdr.rsplit(":", 1)[0].strip("[]") if host_hdr else ""
        own = {engine.net.get("_ipv4") or "", "localhost", "127.0.0.1", "::1"}
        if hostname not in own and not hostname.endswith(".local"):
            try:
                ipaddress.ip_address(hostname)
                if not ipaddress.ip_address(hostname).is_private:
                    return JSONResponse({"detail": "Host not allowed"}, 400)
            except ValueError:
                # DNS-rebinding protection: only IP literals, localhost and .local names are accepted.
                return JSONResponse({"detail": "Host not allowed"}, 400)
        client = request.client.host if request.client else None
        path = request.url.path
        if not _is_loopback(client) and path != "/api/agent/report":
            supplied = request.cookies.get("ni_key") or request.headers.get("x-netintel-key") or request.query_params.get("key")
            if not supplied or not secrets.compare_digest(supplied, key):
                return JSONResponse({"detail": "Access key required. Open the link printed when NetIntel started."}, 401)
        if request.method in ("POST", "PUT", "PATCH", "DELETE") and path != "/api/agent/report":
            origin = request.headers.get("origin")
            if origin and origin.split("://", 1)[-1].lower() != host_hdr:
                return JSONResponse({"detail": "Cross-origin request blocked"}, 403)
        resp = await call_next(request)
        if request.query_params.get("key") and not _is_loopback(client):
            resp.set_cookie("ni_key", key, httponly=True, samesite="strict", max_age=86400 * 365)
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "no-referrer"
        resp.headers["X-Frame-Options"] = "DENY"
        if path.startswith("/api/"):
            resp.headers.setdefault("Cache-Control", "no-store")
        return resp

    def run_blocking(fn, *a):
        return asyncio.get_running_loop().run_in_executor(None, fn, *a)

    # --- capabilities / network ----------------------------------------------
    @app.get("/api/capabilities")
    async def capabilities():
        return await run_blocking(engine.capabilities)

    @app.get("/api/network")
    async def network():
        return engine.network_view()

    @app.post("/api/network/refresh")
    async def network_refresh():
        await run_blocking(engine.refresh_network, True)
        return engine.network_view()

    # --- overview ----------------------------------------------------------------
    @app.get("/api/overview")
    async def overview():
        devs = engine.inv.snapshot()
        now = time.time()
        sec = engine.security_view()
        sev_rank = ["critical", "high", "medium", "low", "info"]
        open_f = [f for f in sec.get("findings") or [] if f.get("status") != "acknowledged" and f["severity"] != "info"]
        risk = {d["id"]: d["level"] for d in sec.get("devices") or []}
        nodes = [{"id": "internet", "kind": "internet", "label": "Internet", "online": engine.monitor.latest.get("internet_up")},
                 {"id": "router", "kind": "router", "label": "Router", "online": True,
                  "device_id": next((d["id"] for d in devs if d.get("is_gateway")), None)}]
        links = [{"from": "internet", "to": "router"}]
        for d in sorted(devs, key=lambda d: (not d.get("online"), engine.inv.display_name(d).lower())):
            if d.get("is_gateway"):
                continue
            if not d.get("online") and now - d.get("last_seen", 0) > 86400:
                continue
            nodes.append({"id": d["id"], "kind": "device", "label": engine.inv.display_name(d), "category": F.val(d.get("category"), "unknown"),
                          "online": d.get("online"), "risk": risk.get(d["id"], "low"), "is_self": d.get("is_self"),
                          "connection": F.val(d.get("connection_type"))})
            links.append({"from": "router", "to": d["id"]})
        joins = engine.db.all("SELECT ts, device_id, kind FROM device_events WHERE kind IN ('joined','new','left') ORDER BY ts DESC LIMIT 12")
        traffic = per_device()
        wifi = engine.net.get("wifi") or {}
        return {
            "devices": {"total": len(devs), "online": sum(1 for d in devs if d.get("online")),
                        "unknown": sum(1 for d in devs if not d.get("known") and not d.get("is_self") and not d.get("is_gateway")),
                        "new_24h": sum(1 for d in devs if now - d.get("first_seen", 0) < 86400)},
            "live": engine.monitor.snapshot(),
            "wifi_signal": wifi.get("signal_pct") or F.unavailable("Not on Wi-Fi"),
            "wifi_rssi": wifi.get("rssi_dbm") or F.unavailable("Not on Wi-Fi"),
            "security": {"score": sec.get("score"), "grade": sec.get("grade"), "open_findings": len(open_f),
                         "highest": next((s for s in sev_rank if any(f["severity"] == s for f in open_f)), None)},
            "top_devices": {"available": traffic["available"], "reason": traffic["reason"],
                            "items": sorted(traffic["items"], key=lambda i: -((i.get("rx_bps") or 0) + (i.get("tx_bps") or 0)))[:5]},
            "recent_joins": [{"device_id": j["device_id"], "name": engine.inv.display_name(engine.inv.get(j["device_id"]) or {"id": j["device_id"]}),
                              "ts": j["ts"], "kind": j["kind"]} for j in joins],
            "alerts": [{"id": f["id"], "severity": f["severity"], "title": f["title"], "ts": f.get("first_seen"), "device_id": f.get("device_id")}
                       for f in open_f[:8]],
            "topology": {"nodes": nodes, "links": links},
            "discovery": {"last": engine.discovery_ts, "methods": engine.methods_used},
        }

    # --- live ----------------------------------------------------------------------
    @app.get("/api/live")
    async def live():
        return engine.monitor.snapshot()

    @app.get("/api/live/history")
    async def live_history(range: str = Query("5m", pattern="^(1m|5m|1h|24h)$")):
        return await run_blocking(engine.monitor.history, range)

    def per_device():
        items = []
        snap = engine.monitor.snapshot()
        self_dev = next((d for d in engine.inv.snapshot() if d.get("is_self")), None)
        if self_dev and snap.get("rx_bps") is not None:
            items.append({"id": self_dev["id"], "name": engine.inv.display_name(self_dev) + " (this computer)",
                          "rx_bytes": snap["rx_total"], "tx_bytes": snap["tx_total"], "rx_bps": snap["rx_bps"],
                          "tx_bps": snap["tx_bps"], "source": "host"})
        for a in engine.agents_cache.values():
            rep = a.get("report") or {}
            net = (rep.get("system") or {}).get("net") or {}
            if a.get("device_id") and any(i["id"] == a["device_id"] for i in items):
                continue
            if a.get("last_report") and time.time() - a["last_report"] < 120 and net:
                d = engine.inv.get(a.get("device_id")) if a.get("device_id") else None
                items.append({"id": a.get("device_id") or a["id"], "name": engine.inv.display_name(d) if d else (a.get("hostname") or "Agent"),
                              "rx_bytes": net.get("rx_bytes"), "tx_bytes": net.get("tx_bytes"), "rx_bps": net.get("rx_bps"),
                              "tx_bps": net.get("tx_bps"), "source": "agent"})
        wan = engine.router.wan or {}
        others = len(items) <= 1
        return {"available": bool(items), "partial": others, "source": "host+agents" if items else None,
                "reason": ("Only this computer's own traffic (and devices running the agent) can be measured. Other devices' traffic "
                           "never passes through this computer on a switched/Wi-Fi network." if others else None),
                "how_to_enable": ["Install the NetIntel agent on computers you own (Settings → Agents).",
                                  "Use a router with per-device accounting (e.g. OpenWrt + nlbwmon) and a supported integration.",
                                  "Advanced: a managed switch with port mirroring feeding this computer."],
                "household": {"rx_bps": wan.get("wan_rx_bps"), "tx_bps": wan.get("wan_tx_bps"),
                              "source": "router WAN counters (UPnP)" if wan.get("wan_rx_bps") is not None else None,
                              "note": None if wan.get("wan_rx_bps") is not None else "Router WAN counters unavailable (UPnP off or not supported)."},
                "items": items}

    @app.get("/api/traffic/per-device")
    async def traffic_per_device():
        return per_device()

    # --- devices -------------------------------------------------------------------
    sec_by_id = lambda: {d["id"]: d for d in engine.security_view().get("devices") or []}

    def device_out(d: dict, sec: dict) -> dict:
        s = sec.get(d["id"])
        a = engine.agent_for_device(d["id"])
        keys = ("id", "mac", "ip", "ipv6", "label", "known", "hostname", "names", "vendor", "randomized_mac", "category", "os", "model",
                "connection_type", "role", "first_seen", "last_seen", "online", "is_gateway", "is_self", "ports", "services",
                "classification", "sources", "ports_checked")
        out = {k: d.get(k) for k in keys}
        out["name"] = engine.inv.display_name(d)
        out["wifi_band"] = (F.measured(d["wifi_band"], "router") if d.get("wifi_band") else
                            F.measured((engine.net.get("wifi") or {}).get("band", {}).get("value"), "this computer") if d.get("is_self") and engine.net.get("_type") == "wifi"
                            else F.unavailable("Requires the router's Wi-Fi client list (router integration)."))
        out["access_point"] = (F.measured(d["access_point"], "router") if d.get("access_point") else
                               F.measured((engine.net.get("wifi") or {}).get("bssid", {}).get("value"), "this computer") if d.get("is_self") and engine.net.get("_type") == "wifi"
                               else F.unavailable("Requires router integration."))
        out["signal"] = F.measured(d["router_signal"], "router") if d.get("router_signal") is not None else F.unavailable("Requires router integration.")
        out["risk"] = {"score": s["score"], "level": s["level"], "finding_ids": s["finding_ids"]} if s else {"score": None, "level": None, "finding_ids": []}
        out["agent"] = {"connected": bool(a and a.get("last_report") and time.time() - a["last_report"] < 90),
                        "last_report": a.get("last_report") if a else None}
        return out

    @app.get("/api/devices")
    async def devices():
        sec = sec_by_id()
        items = [device_out(d, sec) for d in engine.inv.snapshot()]
        items.sort(key=lambda d: (not d["online"], not d["is_gateway"], d["name"].lower()))
        return {"items": items, "updated": engine.discovery_ts, "methods_used": engine.methods_used}

    @app.get("/api/devices/{dev_id}")
    async def device(dev_id: str):
        d = engine.inv.get(dev_id)
        if not d:
            raise HTTPException(404, "Unknown device")
        events = engine.db.all("SELECT ts, kind, detail FROM device_events WHERE device_id=? ORDER BY ts DESC LIMIT 200", (dev_id,))
        a = engine.agent_for_device(dev_id)
        dns_on = engine.dns.running or bool(engine.db.one("SELECT 1 FROM dns_queries WHERE device_id=? LIMIT 1", (dev_id,)))
        findings = [f for f in engine.security_view().get("findings") or [] if f.get("device_id") == dev_id]
        tr = next((i for i in per_device()["items"] if i["id"] == dev_id), None)
        return {"device": device_out(d, sec_by_id()), "events": events, "agent": a.get("report") if a else None,
                "dns": {"available": dns_on,
                        "reason": None if dns_on else "DNS logger is off, or this device does not use it (Settings → DNS logger).",
                        "top_domains": engine.activity.dns_top(24, dev_id), "recent": engine.activity.dns_recent(60, 50, dev_id)},
                "findings": findings,
                "traffic": {"available": bool(tr), "reason": None if tr else "Per-device traffic needs the agent on this device or router accounting.",
                            **({k: tr[k] for k in ("rx_bytes", "tx_bytes", "rx_bps", "tx_bps", "source")} if tr else {})}}

    @app.patch("/api/devices/{dev_id}")
    async def device_patch(dev_id: str, body: dict = Body(...)):
        try:
            d = engine.inv.update(dev_id, {k: body[k] for k in ("label", "known", "category") if k in body})
        except ValueError as e:
            raise HTTPException(400, str(e))
        if not d:
            raise HTTPException(404, "Unknown device")
        return device_out(d, sec_by_id())

    @app.delete("/api/devices/{dev_id}")
    async def device_delete(dev_id: str):
        if not engine.inv.forget(dev_id):
            raise HTTPException(404, "Unknown device")
        return {"ok": True}

    # --- jobs ----------------------------------------------------------------------
    @app.post("/api/scan")
    async def scan_start(body: dict = Body(default={})):
        kind = body.get("kind", "discovery")
        if kind not in ("discovery", "ports", "services", "passive"):
            raise HTTPException(400, "kind must be discovery, ports or services")
        if kind != "passive" and not engine.settings.get("consent_active_scan"):
            raise HTTPException(403, "Active scanning is off. Turn on 'Allow active scans' in Settings to run this scan.")
        if kind != "passive" and body.get("confirm") is not True:
            raise HTTPException(400, "Confirm the scan by sending confirm: true")
        if kind in ("discovery", "passive"):
            jid = engine.jobs.start("discovery", lambda p: engine.discover(p, active=(kind == "discovery")))
        else:
            ids = body.get("device_ids")
            jid = engine.jobs.start("ports", lambda p: engine.port_scan(p, ids, services_detect=(kind == "services")))
        return {"job_id": jid}

    @app.get("/api/jobs")
    async def jobs():
        return {"items": engine.jobs.recent()}

    @app.get("/api/jobs/{jid}")
    async def job(jid: str):
        j = engine.jobs.get(jid)
        if not j:
            raise HTTPException(404, "Unknown job")
        return j

    # --- speed --------------------------------------------------------------------
    @app.post("/api/speedtest")
    async def speed_start():
        if not engine.settings.get("consent_external_lookups"):
            raise HTTPException(403, "External lookups are off in Settings; the speed test contacts speed.cloudflare.com.")
        return {"job_id": engine.jobs.start("speedtest", engine.run_speedtest)}

    @app.get("/api/speedtest/history")
    async def speed_hist(limit: int = Query(50, ge=1, le=1000)):
        return {"items": engine.speed_history(limit)}

    @app.get("/api/diagnosis")
    async def diag():
        return await run_blocking(engine.current_diagnosis)

    @app.get("/api/lan-test/download")
    async def lan_down(bytes: int = Query(25_000_000, ge=1, le=200_000_000)):
        def gen():
            left = bytes
            while left > 0:
                n = min(left, len(RAND))
                yield RAND[:n]
                left -= n
        return StreamingResponse(gen(), media_type="application/octet-stream", headers={"Content-Length": str(bytes), "Cache-Control": "no-store"})

    @app.post("/api/lan-test/upload")
    async def lan_up(request: Request):
        t0 = time.perf_counter()
        n = 0
        async for chunk in request.stream():
            n += len(chunk)
            if n > 300_000_000:
                break
        return {"bytes": n, "seconds": time.perf_counter() - t0}

    @app.post("/api/lan-test/result")
    async def lan_result(request: Request, body: dict = Body(...)):
        def num(k):
            v = body.get(k)
            return float(v) if isinstance(v, (int, float)) and 0 <= v < 100000 else None
        client = request.client.host if request.client else None
        dev = engine.inv.by_ip(client)
        rec = {"ts": time.time(), "download_mbps": num("download_mbps"), "upload_mbps": num("upload_mbps"), "latency_ms": num("latency_ms"),
               "user_agent": str(body.get("user_agent") or "")[:200], "client_ip": client,
               "device_id": dev["id"] if dev else None, "device_name": engine.inv.display_name(dev) if dev else client,
               "same_host": _is_loopback(client)}
        engine.db.execute("INSERT INTO lan_tests(ts,data) VALUES(?,?)", (rec["ts"], json.dumps(rec)))
        return rec

    @app.get("/api/lan-test/history")
    async def lan_hist():
        return {"items": [json.loads(r["data"]) for r in engine.db.all("SELECT data FROM lan_tests ORDER BY ts DESC LIMIT 50")]}

    # --- activity -------------------------------------------------------------------
    @app.get("/api/activity")
    async def activity():
        def build():
            rows, note = engine.activity.host_connections()
            self_dev = next((d for d in engine.inv.snapshot() if d.get("is_self")), None)
            dns_on = engine.dns.running
            dns_any = bool(engine.db.one("SELECT 1 FROM dns_queries LIMIT 1"))
            host = (engine.net.get("_ipv4") or "this computer's IP")
            port = engine.settings.get("dns_logger_port")
            caps = engine.capabilities()["levels"]
            return {
                "levels": {"network": caps["network"],
                           "agent": {"connected_agents": sum(1 for a in engine.agents_view() if a["online"]), "provides": caps["agent"]}},
                "host": {"device_id": self_dev["id"] if self_dev else None, "connections": rows,
                         "note": note or "These are this computer's own connections; other devices' connections are not visible from here."},
                "dns": {"enabled": dns_on, "source": f"DNS logger on UDP {engine.dns.port}" if dns_on else None,
                        "error": engine.dns.error,
                        "reason": None if dns_on else ("The DNS logger is off." if not engine.dns.error else engine.dns.error),
                        "how_to_enable": ["Settings → DNS logger: switch it on (port 53 needs administrator rights; 5353 works without).",
                                          f"Point devices at {host} as their DNS server: in the router's DHCP settings for all devices (port 53 only), "
                                          "or manually per device.",
                                          "Devices using encrypted DNS (DoH/DoT, Private Relay, VPN) will bypass it."],
                        "port": port, "recent": engine.activity.dns_recent(60, 300) if (dns_on or dns_any) else [],
                        "top": engine.activity.dns_top(24) if (dns_on or dns_any) else []},
                "indicators": engine.activity.indicators(rows, self_dev["id"] if self_dev else None),
                "timeline": engine.activity.timeline(24),
                "unusual": engine.activity.unusual(rows),
            }
        return await run_blocking(build)

    # --- agents -----------------------------------------------------------------------
    @app.get("/api/agents")
    async def agents():
        return {"items": engine.agents_view(), "pair": {"enabled": bool(engine.settings.get("agent_pairing_enabled")),
                                                        "lan": bool(engine.settings.get("bind_lan"))}}

    @app.post("/api/agents/token")
    async def agent_token():
        try:
            return engine.new_agent_token()
        except PermissionError as e:
            raise HTTPException(403, str(e))

    @app.get("/api/agents/{aid}")
    async def agent_get(aid: str):
        a = engine.agents_cache.get(aid)
        if not a:
            raise HTTPException(404, "Unknown agent")
        return a.get("report") or {}

    @app.delete("/api/agents/{aid}")
    async def agent_delete(aid: str):
        return {"ok": engine.delete_agent(aid)}

    @app.post("/api/agent/report")
    async def agent_report(request: Request):
        auth = request.headers.get("authorization") or ""
        if not auth.lower().startswith("bearer "):
            raise HTTPException(401, "Missing token")
        raw = await request.body()
        if len(raw) > 2_000_000:
            raise HTTPException(413, "Report too large")
        try:
            body = json.loads(raw)
        except ValueError:
            raise HTTPException(400, "Invalid JSON")
        try:
            return engine.agent_report(auth[7:].strip(), body if isinstance(body, dict) else {})
        except PermissionError as e:
            raise HTTPException(401, str(e))

    # --- security ---------------------------------------------------------------------
    @app.get("/api/security")
    async def security():
        return engine.security_view()

    @app.post("/api/security/run")
    async def security_run():
        return {"job_id": engine.jobs.start("security", lambda p: engine.run_security(p))}

    @app.post("/api/security/findings/{fid}/ack")
    async def security_ack(fid: str):
        return {"ok": engine.sec.acknowledge(fid)}

    # --- router -----------------------------------------------------------------------
    @app.get("/api/router")
    async def router():
        gw_dev = engine.inv.by_ip(engine.net.get("_gateway"))
        return engine.router.summary(engine.net.get("_gateway"), F.val(gw_dev.get("vendor")) if gw_dev else None,
                                     bool(engine.settings.get("consent_active_scan")))

    @app.post("/api/router/connect")
    async def router_connect(body: dict = Body(...)):
        try:
            res = await run_blocking(engine.router.connect, str(body.get("adapter") or ""), str(body.get("url") or ""),
                                     str(body.get("username") or ""), str(body.get("password") or ""))
        except (ValueError, PermissionError, ConnectionError) as e:
            raise HTTPException(400, str(e))
        finally:
            body.pop("password", None)
        engine.jobs.start("discovery", lambda p: engine.discover(p, active=False))
        return res

    @app.post("/api/router/disconnect")
    async def router_disconnect():
        engine.router.disconnect()
        return {"ok": True}

    @app.post("/api/router/refresh")
    async def router_refresh():
        return {"job_id": engine.jobs.start("router", lambda p: engine.router.refresh(engine.net.get("_gateway"), engine.net.get("_ipv4"),
                                                                                       bool(engine.settings.get("consent_active_scan"))))}

    # --- history / exports ----------------------------------------------------------------
    @app.get("/api/history")
    async def hist(days: int = Query(30, ge=1, le=3650)):
        return await run_blocking(history, engine, days)

    @app.get("/api/export/{dataset}")
    async def export(dataset: str, format: str = Query("csv", pattern="^(csv|xlsx|pdf)$"), days: int = Query(30, ge=1, le=3650)):
        try:
            data, media, name = await run_blocking(exports.export, engine, dataset, format, days)
        except NotImplementedError as e:
            raise HTTPException(501, str(e))
        except ValueError as e:
            raise HTTPException(400, str(e))
        return Response(data, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"'})

    # --- settings ----------------------------------------------------------------------------
    @app.get("/api/settings")
    async def settings_get():
        return engine.settings.all()

    @app.put("/api/settings")
    async def settings_put(body: dict = Body(...)):
        try:
            out = engine.settings.update(body)
        except ValueError as e:
            raise HTTPException(400, str(e))
        if any(k.startswith("dns_logger") or k == "dns_upstream" for k in body):
            await run_blocking(engine.apply_dns_logger)
        if "consent_external_lookups" in body and body["consent_external_lookups"]:
            engine.jobs.start("network", lambda p: engine.refresh_network(True))
        return out

    @app.get("/api/settings/oui")
    async def oui_meta():
        return oui.meta()

    @app.post("/api/settings/oui/update")
    async def oui_update():
        if not engine.settings.get("consent_oui_download"):
            raise HTTPException(403, "Allow the OUI download in Settings first (it contacts standards-oui.ieee.org).")

        def run(p):
            res = oui.download_ieee(p)
            engine.inv.reset_vendors()
            return res
        return {"job_id": engine.jobs.start("oui", run)}

    @app.post("/api/data/purge")
    async def purge(body: dict = Body(...)):
        what = body.get("what")
        if what == "dns":
            engine.db.execute("DELETE FROM dns_queries")
        elif what == "history":
            for t in ("samples", "speedtests", "lan_tests", "device_events", "security_events", "outages", "dns_queries"):
                engine.db.execute(f"DELETE FROM {t}")
        elif what == "all":
            for t in ("samples", "speedtests", "lan_tests", "device_events", "security_events", "outages", "dns_queries",
                      "devices", "findings", "agents"):
                engine.db.execute(f"DELETE FROM {t}")
            engine.inv.devices.clear()
            engine.agents_cache.clear()
            engine.sec.last = None
        else:
            raise HTTPException(400, "what must be dns, history or all")
        return {"ok": True}

    @app.get("/api/access")
    async def access(request: Request):
        """The LAN link (with access key), shown only to someone sitting at this computer."""
        client = request.client.host if request.client else None
        lan = bool(engine.settings.get("bind_lan"))
        if not _is_loopback(client):
            return {"lan_enabled": lan, "url": None}
        ip = engine.net.get("_ipv4")
        return {"lan_enabled": lan, "restart_needed": lan and not app.state.listening_lan,
                "url": f"http://{ip}:{port}/?key={key}" if ip else None}

    @app.get("/api/version")
    async def version():
        return {"version": __version__, "defaults": DEFAULTS}

    # --- websocket ---------------------------------------------------------------------------
    @app.websocket("/ws")
    async def ws(socket: WebSocket):
        client = socket.client.host if socket.client else None
        if not _is_loopback(client):
            supplied = socket.cookies.get("ni_key") or socket.query_params.get("key")
            if not supplied or not secrets.compare_digest(supplied, key):
                await socket.close(code=4401)
                return
        origin = socket.headers.get("origin")
        host_hdr = (socket.headers.get("host") or "").lower()
        if origin and origin.split("://", 1)[-1].lower() != host_hdr:
            await socket.close(code=4403)
            return
        await socket.accept()
        loop = asyncio.get_running_loop()
        q: asyncio.Queue = asyncio.Queue(maxsize=200)

        def cb(kind, data):
            def put():
                if q.full():
                    try:
                        q.get_nowait()
                    except asyncio.QueueEmpty:
                        pass
                q.put_nowait({"type": kind, "data": data})
            loop.call_soon_threadsafe(put)

        engine.subscribe(cb)
        try:
            await socket.send_json({"type": "live", "data": engine.monitor.snapshot()})
            while True:
                msg = await q.get()
                await socket.send_text(json.dumps(msg, default=str))
        except (WebSocketDisconnect, RuntimeError, ConnectionError):
            pass
        finally:
            engine.unsubscribe(cb)

    # --- static dashboard -----------------------------------------------------------------------
    @app.get("/")
    async def index(request: Request):
        if request.query_params.get("key"):
            r = RedirectResponse("/")
            r.set_cookie("ni_key", key, httponly=True, samesite="strict", max_age=86400 * 365)
            return r
        return Response((WEB / "index.html").read_bytes(), media_type="text/html; charset=utf-8",
                        headers={"Cache-Control": "no-cache"})

    if WEB.exists():
        app.mount("/", StaticFiles(directory=str(WEB), html=True), name="web")
    return app
