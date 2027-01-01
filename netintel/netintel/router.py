"""Router intelligence through officially supported, read-only interfaces.

1. UPnP Internet Gateway Device (no login): WAN IP, link status, uptime, total
   WAN byte counters, port mappings created via UPnP.
2. Admin interface detection (with active-scan consent): one GET of the
   router's web page to read its title and Server header.
3. Credentialed adapters, only if you enter credentials in the UI:
   - OpenWrt (ubus JSON-RPC, as used by LuCI)
   - TR-064 (SOAP; AVM FRITZ!Box and many ISP routers)
   Credentials live in memory only, are never written to disk or logs, and are
   forgotten when NetIntel stops. Only read ("get") calls are ever made.
"""

from __future__ import annotations

import html
import json
import re
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from . import facts as F
from .discovery import ssdp
from .util import log, norm_mac

UA = {"User-Agent": "NetIntel/0.1"}


def _strip_ns(tag: str) -> str:
    return re.sub(r"\{.*?\}", "", tag)


def soap(control_url: str, service: str, action: str, args: dict | None = None, opener=None, timeout: float = 4) -> dict | None:
    body = "".join(f"<{k}>{html.escape(str(v))}</{k}>" for k, v in (args or {}).items())
    envelope = ('<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
                's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
                f'<u:{action} xmlns:u="{service}">{body}</u:{action}></s:Body></s:Envelope>')
    req = urllib.request.Request(control_url, data=envelope.encode(), method="POST", headers={
        **UA, "Content-Type": 'text/xml; charset="utf-8"', "SOAPAction": f'"{service}#{action}"'})
    try:
        op = opener or urllib.request.build_opener()
        with op.open(req, timeout=timeout) as r:
            root = ET.fromstring(r.read(1_000_000))
    except urllib.error.HTTPError as e:
        try:
            root = ET.fromstring(e.read())
            code = next((el.text for el in root.iter() if _strip_ns(el.tag) == "errorCode"), None)
            return {"_error": code or str(e.code)}
        except Exception:
            return {"_error": str(e.code)}
    except Exception:
        return None
    resp = next((el for el in root.iter() if _strip_ns(el.tag) == f"{action}Response"), None)
    if resp is None:
        return {}
    return {_strip_ns(c.tag): (c.text or "") for c in resp}


# --- UPnP IGD -------------------------------------------------------------

class UPnPIGD:
    def __init__(self):
        self.device: dict | None = None
        self.wan_service: tuple[str, str] | None = None
        self.cif_service: tuple[str, str] | None = None
        self.reason = "Not checked yet"
        self._last_bytes = None
        self.wan_rate = {"rx_bps": None, "tx_bps": None, "ts": None}

    def discover(self, gateway: str | None, source_ip: str | None) -> bool:
        results = ssdp.search(3.0, st="urn:schemas-upnp-org:device:InternetGatewayDevice:1", source_ip=source_ip)
        results += ssdp.search(2.0, st="urn:schemas-upnp-org:device:InternetGatewayDevice:2", source_ip=source_ip)
        if gateway:
            results.sort(key=lambda r: r["ip"] != gateway)
        for r in results:
            if not r.get("location"):
                continue
            d = ssdp.fetch_description(r["location"])
            if not d:
                continue
            for s in d["services"]:
                if any(x in s["type"] for x in ("WANIPConnection", "WANPPPConnection")) and s["control_url"]:
                    self.wan_service = (s["control_url"], s["type"])
                if "WANCommonInterfaceConfig" in s["type"] and s["control_url"]:
                    self.cif_service = (s["control_url"], s["type"])
            if self.wan_service or self.cif_service:
                d["ip"] = r["ip"]
                d["server"] = r.get("server")
                self.device = d
                self.reason = None
                return True
        self.reason = ("No UPnP Internet Gateway Device answered. UPnP is disabled on the router (which is the more secure "
                       "setting) or multicast is blocked.")
        return False

    def wan(self) -> dict:
        out: dict = {}
        if self.wan_service:
            url, svc = self.wan_service
            r = soap(url, svc, "GetExternalIPAddress") or {}
            out["external_ip"] = r.get("NewExternalIPAddress") or None
            r = soap(url, svc, "GetStatusInfo") or {}
            out["connection_status"] = r.get("NewConnectionStatus") or None
            out["uptime_s"] = int(r["NewUptime"]) if (r.get("NewUptime") or "").isdigit() else None
        if self.cif_service:
            url, svc = self.cif_service
            rx = soap(url, svc, "GetTotalBytesReceived") or {}
            tx = soap(url, svc, "GetTotalBytesSent") or {}
            link = soap(url, svc, "GetCommonLinkProperties") or {}
            to_int = lambda s: int(s) if (s or "").isdigit() else None
            out["bytes_received"] = to_int(rx.get("NewTotalBytesReceived"))
            out["bytes_sent"] = to_int(tx.get("NewTotalBytesSent"))
            up, down = to_int(link.get("NewLayer1UpstreamMaxBitRate")), to_int(link.get("NewLayer1DownstreamMaxBitRate"))
            out["link_up_mbps"] = round(up / 1e6, 1) if up else None
            out["link_down_mbps"] = round(down / 1e6, 1) if down else None
            out["physical_link"] = link.get("NewPhysicalLinkStatus") or None
            self._rate(out["bytes_received"], out["bytes_sent"])
        out.update({"wan_rx_bps": self.wan_rate["rx_bps"], "wan_tx_bps": self.wan_rate["tx_bps"]})
        return out

    def _rate(self, rx, tx) -> None:
        now = time.time()
        if rx is None or tx is None:
            return
        if self._last_bytes:
            t0, rx0, tx0 = self._last_bytes
            dt = now - t0
            wrap = 2 ** 32
            drx = (rx - rx0) % wrap  # many routers use 32-bit counters
            dtx = (tx - tx0) % wrap
            if dt > 0:
                self.wan_rate = {"rx_bps": drx * 8 / dt, "tx_bps": dtx * 8 / dt, "ts": now}
        self._last_bytes = (now, rx, tx)

    def port_mappings(self, limit: int = 128) -> list[dict]:
        if not self.wan_service:
            return []
        url, svc = self.wan_service
        out = []
        for i in range(limit):
            r = soap(url, svc, "GetGenericPortMappingEntry", {"NewPortMappingIndex": i})
            if not r or "_error" in r:
                break
            out.append({"external_port": r.get("NewExternalPort"), "internal_client": r.get("NewInternalClient"),
                        "internal_port": r.get("NewInternalPort"), "protocol": r.get("NewProtocol"),
                        "description": r.get("NewPortMappingDescription"), "enabled": r.get("NewEnabled") in ("1", "true"),
                        "lease_s": int(r["NewLeaseDuration"]) if (r.get("NewLeaseDuration") or "").isdigit() else None,
                        "remote_host": r.get("NewRemoteHost") or None})
        return out


# --- admin page detection -------------------------------------------------

VENDOR_HINTS = [
    ("openwrt", "OpenWrt"), ("luci", "OpenWrt"), ("fritz!box", "AVM FRITZ!Box"), ("fritz", "AVM"),
    ("asuswrt", "ASUS"), ("asus", "ASUS"), ("tp-link", "TP-Link"), ("tplink", "TP-Link"), ("deco", "TP-Link Deco"),
    ("netgear", "NETGEAR"), ("orbi", "NETGEAR Orbi"), ("linksys", "Linksys"), ("velop", "Linksys Velop"),
    ("unifi", "Ubiquiti UniFi"), ("ubiquiti", "Ubiquiti"), ("edgeos", "Ubiquiti EdgeOS"), ("mikrotik", "MikroTik"),
    ("routeros", "MikroTik"), ("eero", "eero"), ("synology", "Synology"), ("draytek", "DrayTek"), ("vigor", "DrayTek"),
    ("zyxel", "Zyxel"), ("huawei", "Huawei"), ("zte", "ZTE"), ("sagemcom", "Sagemcom"), ("technicolor", "Technicolor"),
    ("arris", "ARRIS"), ("xfinity", "Xfinity"), ("d-link", "D-Link"), ("tenda", "Tenda"), ("opnsense", "OPNsense"),
    ("pfsense", "pfSense"), ("gl.inet", "GL.iNet"), ("nokia", "Nokia"), ("etisalat", "e&"), ("stc", "stc"),
]


def detect_admin(gateway: str) -> dict:
    found: dict = {}
    for scheme, port in (("http", 80), ("https", 443)):
        url = f"{scheme}://{gateway}/" if port in (80, 443) else f"{scheme}://{gateway}:{port}/"
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE  # routers use self-signed certificates; we only read the title
        try:
            req = urllib.request.Request(url, headers=UA)
            opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))
            with opener.open(req, timeout=4) as r:
                body = r.read(200_000).decode("utf-8", "replace")
                server = r.headers.get("Server")
                final = r.geturl()
        except urllib.error.HTTPError as e:
            body = (e.read(50_000) or b"").decode("utf-8", "replace")
            server = e.headers.get("Server") if e.headers else None
            final = url
        except Exception:
            continue
        title = re.search(r"<title[^>]*>(.*?)</title>", body, re.I | re.S)
        found.setdefault("admin_url", final)
        found[f"{scheme}"] = True
        if server:
            found.setdefault("server_header", server)
        if title and title.group(1).strip():
            found.setdefault("page_title", html.unescape(title.group(1).strip())[:120])
        text = (body[:20000] + " " + (server or "")).lower()
        for key, vendor in VENDOR_HINTS:
            if key in text:
                found.setdefault("vendor_hint", vendor)
                break
    return found


# --- credentialed adapters ------------------------------------------------

class RouterAdapter:
    id = "base"
    name = "Router"

    def __init__(self, url: str, username: str, password: str):
        self.url = url.rstrip("/")
        self.username = username
        self._password = password  # kept in memory only

    def forget(self) -> None:
        self._password = None

    def fetch(self) -> dict:
        raise NotImplementedError


class OpenWrtAdapter(RouterAdapter):
    id = "openwrt"
    name = "OpenWrt (ubus JSON-RPC)"
    NULL_SID = "0" * 32

    def __init__(self, url, username, password):
        super().__init__(url, username or "root", password)
        self.sid = None
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        self.opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))

    def _call(self, sid, obj, method, args=None):
        payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "call", "params": [sid, obj, method, args or {}]}).encode()
        req = urllib.request.Request(self.url + "/ubus", data=payload, headers={**UA, "Content-Type": "application/json"})
        with self.opener.open(req, timeout=6) as r:
            res = json.loads(r.read(4_000_000)).get("result")
        if not res or res[0] != 0:
            return None
        return res[1] if len(res) > 1 else {}

    def login(self) -> None:
        r = self._call(self.NULL_SID, "session", "login", {"username": self.username, "password": self._password})
        if not r or not r.get("ubus_rpc_session"):
            raise PermissionError("OpenWrt rejected the login (check the username/password and that the rpcd/uhttpd-mod-ubus packages are installed).")
        self.sid = r["ubus_rpc_session"]

    def get(self, obj, method, args=None):
        if not self.sid:
            self.login()
        try:
            return self._call(self.sid, obj, method, args)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                self.login()
                return self._call(self.sid, obj, method, args)
            raise

    def fetch(self) -> dict:
        src = "OpenWrt ubus"
        out: dict = {}
        board = self.get("system", "board") or {}
        rel = board.get("release") or {}
        out["model"] = board.get("model")
        out["vendor"] = "OpenWrt"
        out["firmware"] = " ".join(x for x in (rel.get("distribution"), rel.get("version"), rel.get("revision")) if x) or None
        leases = (self.get("luci-rpc", "getDHCPLeases") or {}).get("dhcp_leases") or []
        out["dhcp_leases"] = [{"hostname": l.get("hostname"), "ip": l.get("ipaddr"), "mac": norm_mac(l.get("macaddr")),
                               "expires_s": l.get("expires")} for l in leases]
        hints = self.get("luci-rpc", "getHostHints") or {}
        out["arp"] = [{"mac": norm_mac(m), "ip": (h.get("ipaddrs") or [None])[0], "name": h.get("name")} for m, h in hints.items()]
        wifi_clients = []
        devs = (self.get("iwinfo", "devices") or {}).get("devices") or []
        for dev in devs:
            info = self.get("iwinfo", "info", {"device": dev}) or {}
            assoc = (self.get("iwinfo", "assoclist", {"device": dev}) or {}).get("results") or []
            band = "5 GHz" if (info.get("frequency") or 0) > 4900 else "2.4 GHz" if info.get("frequency") else None
            if (info.get("frequency") or 0) > 5925:
                band = "6 GHz"
            for a in assoc:
                wifi_clients.append({"mac": norm_mac(a.get("mac")), "signal_dbm": a.get("signal"), "noise_dbm": a.get("noise"),
                                     "rx_rate_mbps": ((a.get("rx") or {}).get("rate") or 0) / 1000 or None,
                                     "tx_rate_mbps": ((a.get("tx") or {}).get("rate") or 0) / 1000 or None,
                                     "ssid": info.get("ssid"), "band": band, "ap": dev, "inactive_ms": a.get("inactive")})
        out["wifi_clients"] = wifi_clients
        wireless = (self.get("uci", "get", {"config": "wireless"}) or {}).get("values") or {}
        ifaces = []
        for sec in wireless.values():
            if sec.get(".type") == "wifi-iface":
                ifaces.append({"ssid": sec.get("ssid"), "encryption": sec.get("encryption"), "network": sec.get("network"),
                               "disabled": sec.get("disabled") == "1", "isolate": sec.get("isolate") == "1",
                               "wps": sec.get("wps_pushbutton") == "1"})  # 'key' is deliberately never read out
        out["wifi_networks"] = ifaces
        out["guest_network"] = [i for i in ifaces if (i.get("network") or "") not in ("lan", "") or i.get("isolate")]
        fw = (self.get("uci", "get", {"config": "firewall"}) or {}).get("values") or {}
        out["port_forwards"] = [{"name": s.get("name"), "proto": s.get("proto"), "external_port": s.get("src_dport"),
                                 "internal_client": s.get("dest_ip"), "internal_port": s.get("dest_port"),
                                 "enabled": s.get("enabled") != "0"} for s in fw.values() if s.get(".type") == "redirect"]
        zones = [s for s in fw.values() if s.get(".type") == "zone"]
        wan = next((z for z in zones if z.get("name") == "wan"), None)
        out["firewall"] = ({"wan_input": wan.get("input"), "wan_forward": wan.get("forward"), "masquerade": wan.get("masq") == "1"}
                           if wan else None)
        upnp = (self.get("uci", "get", {"config": "upnpd"}) or {}).get("values") or {}
        cfg = next((s for s in upnp.values() if s.get(".type") == "upnpd"), None)
        out["upnp_status"] = ("enabled" if cfg.get("enabled") == "1" else "disabled") if cfg else "package not installed"
        dhcp = (self.get("uci", "get", {"config": "dhcp"}) or {}).get("values") or {}
        dns_srv = [s.get("server") for s in dhcp.values() if s.get(".type") == "dnsmasq" and s.get("server")]
        wanst = self.get("network.interface.wan", "status") or {}
        out["dns_config"] = {"forwarders": dns_srv[0] if dns_srv else None, "wan_dns": wanst.get("dns-server")}
        out["wan_ip"] = ((wanst.get("ipv4-address") or [{}])[0]).get("address")
        out["parental_controls"] = None
        out["bandwidth_per_device"] = None
        out["_source"] = src
        out["_limits"] = {"bandwidth_per_device": "Install nlbwmon (luci-app-nlbwmon) on the router for per-device traffic accounting.",
                          "parental_controls": "OpenWrt has no standard parental-control API."}
        return out


class TR064Adapter(RouterAdapter):
    id = "tr064"
    name = "TR-064 (FRITZ!Box and many ISP routers)"

    def __init__(self, url, username, password):
        super().__init__(url, username, password)
        p = urllib.parse.urlparse(self.url if "://" in self.url else "http://" + self.url)
        self.base = f"{p.scheme}://{p.hostname}:{p.port or 49000}"
        mgr = urllib.request.HTTPPasswordMgrWithDefaultRealm()
        mgr.add_password(None, self.base, username or "", password)
        self.opener = urllib.request.build_opener(urllib.request.HTTPDigestAuthHandler(mgr))
        self.services: dict[str, str] = {}

    def _load(self) -> None:
        with urllib.request.urlopen(urllib.request.Request(self.base + "/tr64desc.xml", headers=UA), timeout=5) as r:
            root = ET.fromstring(r.read())
        for svc in root.iter():
            if _strip_ns(svc.tag) == "service":
                st = next((c.text for c in svc if _strip_ns(c.tag) == "serviceType"), None)
                cu = next((c.text for c in svc if _strip_ns(c.tag) == "controlURL"), None)
                if st and cu:
                    self.services.setdefault(st, self.base + cu)

    def call(self, svc_prefix: str, action: str, args=None) -> dict | None:
        if not self.services:
            self._load()
        st = next((s for s in self.services if s.startswith(svc_prefix)), None)
        if not st:
            return None
        r = soap(self.services[st], st, action, args, opener=self.opener, timeout=6)
        if r and r.get("_error") in ("401", "606"):
            raise PermissionError("The router rejected the TR-064 login (check the username/password and that "
                                  "'Allow access for applications' / TR-064 is enabled).")
        return r

    def fetch(self) -> dict:
        out: dict = {"_source": "TR-064"}
        info = self.call("urn:dslforum-org:service:DeviceInfo:", "GetInfo") or {}
        out["vendor"] = info.get("NewManufacturerName")
        out["model"] = info.get("NewModelName")
        out["firmware"] = info.get("NewSoftwareVersion")
        ui = self.call("urn:dslforum-org:service:UserInterface:", "GetInfo") or {}
        if ui.get("NewUpgradeAvailable") is not None:
            out["firmware_update"] = {"available": ui.get("NewUpgradeAvailable") == "1",
                                      "version": ui.get("NewX_AVM-DE_Version") or None}
        n = self.call("urn:dslforum-org:service:Hosts:", "GetHostNumberOfEntries") or {}
        hosts = []
        for i in range(min(int(n.get("NewHostNumberOfEntries") or 0), 256)):
            h = self.call("urn:dslforum-org:service:Hosts:", "GetGenericHostEntry", {"NewIndex": i}) or {}
            hosts.append({"ip": h.get("NewIPAddress"), "mac": norm_mac(h.get("NewMACAddress")), "hostname": h.get("NewHostName"),
                          "active": h.get("NewActive") == "1", "interface": h.get("NewInterfaceType"),
                          "lease_s": int(h["NewLeaseTimeRemaining"]) if (h.get("NewLeaseTimeRemaining") or "").isdigit() else None})
        out["clients"] = hosts
        out["dhcp_leases"] = [h for h in hosts if h.get("lease_s")]
        wifi_nets, wifi_clients = [], []
        for idx in range(1, 5):
            svc = f"urn:dslforum-org:service:WLANConfiguration:{idx}"
            wi = self.call(svc, "GetInfo")
            if not wi:
                break
            # GetSecurityKeys is deliberately never called.
            wifi_nets.append({"ssid": wi.get("NewSSID"), "enabled": wi.get("NewEnable") == "1", "channel": wi.get("NewChannel"),
                              "standard": wi.get("NewStandard"), "security": wi.get("NewBeaconType"),
                              "encryption": wi.get("NewWPAEncryptionModes") or wi.get("NewIEEE11iEncryptionModes"),
                              "guest": idx >= 3})
            total = self.call(svc, "GetTotalAssociations") or {}
            for j in range(min(int(total.get("NewTotalAssociations") or 0), 128)):
                a = self.call(svc, "GetGenericAssociatedDeviceInfo", {"NewAssociatedDeviceIndex": j}) or {}
                wifi_clients.append({"mac": norm_mac(a.get("NewAssociatedDeviceMACAddress")), "ip": a.get("NewAssociatedDeviceIPAddress"),
                                     "signal_pct": int(a["NewX_AVM-DE_SignalStrength"]) if (a.get("NewX_AVM-DE_SignalStrength") or "").isdigit() else None,
                                     "tx_rate_mbps": int(a["NewX_AVM-DE_Speed"]) if (a.get("NewX_AVM-DE_Speed") or "").isdigit() else None,
                                     "ssid": wi.get("NewSSID"), "band": None, "ap": f"WLAN {idx}"})
        out["wifi_networks"] = wifi_nets
        out["wifi_clients"] = wifi_clients
        out["guest_network"] = [w for w in wifi_nets if w.get("guest")]
        wan = self.call("urn:dslforum-org:service:WANIPConnection:", "GetExternalIPAddress") or \
            self.call("urn:dslforum-org:service:WANPPPConnection:", "GetExternalIPAddress") or {}
        out["wan_ip"] = wan.get("NewExternalIPAddress")
        pf = []
        for i in range(64):
            r = self.call("urn:dslforum-org:service:WANIPConnection:", "GetGenericPortMappingEntry", {"NewPortMappingIndex": i})
            if not r or "_error" in r:
                break
            pf.append({"name": r.get("NewPortMappingDescription"), "proto": r.get("NewProtocol"), "external_port": r.get("NewExternalPort"),
                       "internal_client": r.get("NewInternalClient"), "internal_port": r.get("NewInternalPort"),
                       "enabled": r.get("NewEnabled") == "1"})
        out["port_forwards"] = pf
        lan = self.call("urn:dslforum-org:service:LANHostConfigManagement:", "GetInfo") or {}
        out["dns_config"] = {"dns_servers": lan.get("NewDNSServers"), "dhcp_enabled": lan.get("NewDHCPServerEnable") == "1"}
        upnp = self.call("urn:dslforum-org:service:X_AVM-DE_UPnP:", "GetInfo")
        out["upnp_status"] = (("enabled" if upnp.get("NewEnable") == "1" else "disabled") if upnp else None)
        out["firewall"] = None
        out["parental_controls"] = None
        out["bandwidth_per_device"] = None
        out["_limits"] = {"firewall": "TR-064 does not expose firewall rules.",
                          "parental_controls": "Parental controls are not exposed through TR-064.",
                          "bandwidth_per_device": "TR-064 does not report per-device traffic counters."}
        return out


ADAPTERS = {"openwrt": OpenWrtAdapter, "tr064": TR064Adapter}


class Router:
    def __init__(self, settings):
        self.settings = settings
        self.igd = UPnPIGD()
        self.adapter: RouterAdapter | None = None
        self.adapter_data: dict | None = None
        self.adapter_error: str | None = None
        self.adapter_ts: float | None = None
        self.admin: dict = {}
        self.wan: dict = {}
        self.mappings: list[dict] = []
        self.checked: float | None = None
        self._lock = threading.Lock()

    def connect(self, adapter_id: str, url: str, username: str, password: str) -> dict:
        cls = ADAPTERS.get(adapter_id)
        if not cls:
            raise ValueError("Unknown router integration")
        if not re.match(r"^https?://[\w.\-:\[\]]+(/.*)?$", url or ""):
            raise ValueError("Router URL must look like http://192.168.1.1")
        host = urllib.parse.urlparse(url).hostname or ""
        from .util import is_private_ip
        if not is_private_ip(host):
            raise ValueError("Only routers on your private network can be connected.")
        a = cls(url, username, password)
        try:
            data = a.fetch()
        except PermissionError as e:
            a.forget()
            raise
        except Exception as e:
            a.forget()
            raise ConnectionError(f"Could not read from the router: {type(e).__name__}") from None
        with self._lock:
            if self.adapter:
                self.adapter.forget()
            self.adapter, self.adapter_data, self.adapter_ts, self.adapter_error = a, data, time.time(), None
        return {"ok": True, "message": f"Connected via {a.name}. Credentials are held in memory only."}

    def disconnect(self) -> None:
        with self._lock:
            if self.adapter:
                self.adapter.forget()
            self.adapter = None
            self.adapter_data = None

    def refresh(self, gateway: str | None, source_ip: str | None, active_ok: bool) -> None:
        if not self.igd.device:
            self.igd.discover(gateway, source_ip)
        if self.igd.device:
            self.wan = self.igd.wan()
            self.mappings = self.igd.port_mappings()
        if active_ok and gateway:
            try:
                self.admin = detect_admin(gateway)
            except Exception:
                log.exception("admin detection failed")
        if self.adapter:
            try:
                self.adapter_data = self.adapter.fetch()
                self.adapter_ts = time.time()
                self.adapter_error = None
            except Exception as e:
                self.adapter_error = f"Last refresh failed: {type(e).__name__}"
        self.checked = time.time()

    def poll_wan(self) -> None:
        if self.igd.cif_service:
            try:
                self.wan.update(self.igd.wan())
            except Exception:
                pass

    # --- presentation -----------------------------------------------------
    def summary(self, gateway: str | None, gateway_vendor: str | None, active_ok: bool) -> dict:
        d = self.igd.device or {}
        a = self.adapter_data or {}
        asrc = a.get("_source")
        limits = a.get("_limits") or {}
        need_login = "Requires router login (OpenWrt or TR-064 integration)."

        def af(key, transform=None, missing=None):
            if not self.adapter:
                return F.unavailable(need_login)
            v = a.get(key)
            if v is None or v == []:
                return F.unavailable(limits.get(key) or missing or f"Not reported by {asrc}", asrc)
            return F.measured(transform(v) if transform else v, asrc)

        vendor = (F.measured(a["vendor"], asrc) if a.get("vendor") else
                  F.measured(d.get("manufacturer"), "UPnP description") if d.get("manufacturer") else
                  F.inferred(self.admin.get("vendor_hint"), "admin page content") if self.admin.get("vendor_hint") else
                  F.inferred(gateway_vendor, "gateway MAC vendor (OUI)", "The network chip maker, which is usually but not always the router brand.")
                  if gateway_vendor else F.unavailable("Router vendor not discoverable without UPnP, active detection or login."))
        model_v = a.get("model") or " ".join(x for x in (d.get("model_name"), d.get("model_number")) if x)
        model = (F.measured(model_v, asrc or "UPnP description") if model_v else
                 F.unavailable("Model not exposed. Enable UPnP, or connect a router integration."))
        fw = a.get("firmware")
        fw_update = a.get("firmware_update")
        firmware = (F.measured(fw, asrc, ("Update available: " + (fw_update.get("version") or "yes")) if fw_update and fw_update.get("available") else
                                  ("Router reports no update available" if fw_update else "Up-to-date status cannot be verified through this interface."))
                    if fw else F.unavailable(need_login if not self.adapter else "Firmware version not exposed."))
        admin_url = self.admin.get("admin_url")
        detected = {
            "vendor": vendor, "model": model, "firmware": firmware,
            "admin_url": (F.measured(admin_url, "HTTP check") if admin_url else
                          F.unavailable("Enable active checks in Settings to detect the admin page." if not active_ok
                                        else "No web interface answered on ports 80/443.")),
            "admin_https": (F.measured(bool(self.admin.get("https")), "HTTP check") if self.admin
                            else F.unavailable("Not checked")),
            "server_header": F.measured(self.admin.get("server_header"), "HTTP check") if self.admin.get("server_header") else F.unavailable("Not reported"),
            "page_title": F.measured(self.admin.get("page_title"), "HTTP check") if self.admin.get("page_title") else F.unavailable("Not reported"),
        }
        upnp_status = (F.measured("enabled (answering UPnP IGD requests)", "UPnP discovery") if self.igd.device
                       else af("upnp_status") if self.adapter and a.get("upnp_status")
                       else F.inferred("disabled or unreachable", "no UPnP IGD answered", self.igd.reason) if self.checked
                       else F.unavailable("Not checked yet"))
        pf = a.get("port_forwards")
        data = {
            "clients": af("clients", missing="Client list not exposed") if (a.get("clients") or not a.get("arp")) else af("arp"),
            "dhcp_leases": af("dhcp_leases"),
            "arp": af("arp", missing="Router ARP table not exposed by this interface"),
            "wifi_clients": af("wifi_clients"),
            "guest_network": (F.measured("Configured" if a.get("guest_network") else "Not configured", asrc) if self.adapter and "guest_network" in a
                              else F.unavailable(need_login)),
            "port_forwards": (F.measured(pf, asrc) if self.adapter and pf is not None else F.unavailable(need_login)),
            "upnp_status": upnp_status,
            "dns_config": af("dns_config"),
            "firewall": af("firewall"),
            "firmware": firmware,
            "parental_controls": af("parental_controls"),
            "bandwidth_per_device": af("bandwidth_per_device"),
            "signal_per_client": af("wifi_clients", transform=lambda v: [{"mac": c["mac"], "signal_dbm": c.get("signal_dbm"),
                                                                          "signal_pct": c.get("signal_pct")} for c in v]),
            "wifi_networks": af("wifi_networks"),
        }
        limitations = []
        if not self.igd.device:
            limitations.append("UPnP IGD is not available, so WAN counters, router model and UPnP port mappings cannot be read without a login. "
                               "(Leaving UPnP off is the more secure choice.)")
        if not self.adapter:
            limitations.append("No router login connected: DHCP leases, Wi-Fi client list, per-client signal, guest network, port "
                               "forwards, firewall and firmware details need an officially supported API and your credentials.")
        limitations.append("Most consumer routers (and mesh systems like eero, Google/Nest Wifi, Deco, Orbi) expose these only through their "
                           "vendor app or cloud, with no documented local API. NetIntel does not scrape web interfaces or use undocumented endpoints.")
        alternatives = [
            "Enable TR-064 'access for applications' (FRITZ!Box and many ISP routers) and connect with the TR-064 integration.",
            "On OpenWrt, install uhttpd-mod-ubus/rpcd and connect with the OpenWrt integration; add nlbwmon for per-device traffic.",
            "Use the DNS logger and point your router's DHCP DNS setting at this computer to see per-device lookups.",
            "Install the NetIntel agent on computers you own for per-app activity and bandwidth.",
            "A managed switch with port mirroring (SPAN) plus a capture tool would allow full traffic analysis; NetIntel does not require it.",
        ]
        return {
            "gateway": gateway, "checked": self.checked, "detected": detected,
            "upnp": {"available": bool(self.igd.device), "reason": self.igd.reason,
                     "device": {k: d.get(k) for k in ("friendly_name", "manufacturer", "model_name", "model_number",
                                                       "model_description", "device_type", "presentation_url", "server", "ip")} if d else None,
                     "wan": self.wan or None, "port_mappings": self.mappings},
            "integrations": [{"id": k, "name": c.name, "connected": bool(self.adapter and self.adapter.id == k),
                              "detail": (self.adapter_error or (f"Last read {time.strftime('%H:%M:%S', time.localtime(self.adapter_ts))}" if self.adapter_ts else None))
                              if self.adapter and self.adapter.id == k else None} for k, c in ADAPTERS.items()],
            "data": data, "limitations": limitations, "alternatives": alternatives,
        }

    def client_hints(self) -> list[dict]:
        """Observations for the inventory from router data (names, connection type, band, signal)."""
        a = self.adapter_data or {}
        obs: dict[str, dict] = {}
        for l in a.get("dhcp_leases") or []:
            if l.get("mac"):
                obs.setdefault(l["mac"], {"mac": l["mac"], "ip": l.get("ip"), "source": "router", "names": {}})["names"]["dhcp"] = l.get("hostname") or None
        for c in a.get("clients") or []:
            if c.get("mac"):
                o = obs.setdefault(c["mac"], {"mac": c["mac"], "ip": c.get("ip"), "source": "router", "names": {}})
                if c.get("hostname"):
                    o["names"]["dhcp"] = c["hostname"]
                itf = (c.get("interface") or "").lower()
                if itf:
                    o["router_conn"] = "Wi-Fi" if "802.11" in itf or "wlan" in itf else "Ethernet" if "ethernet" in itf else c["interface"]
                if not c.get("active"):
                    o["historic"] = True
        for w in a.get("wifi_clients") or []:
            if w.get("mac"):
                o = obs.setdefault(w["mac"], {"mac": w["mac"], "source": "router", "names": {}})
                o["router_conn"] = "Wi-Fi"
                o["wifi_band"] = w.get("band")
                o["access_point"] = " ".join(x for x in (w.get("ssid"), f"({w['ap']})" if w.get("ap") else None) if x) or None
                o["router_signal"] = w.get("signal_dbm") if w.get("signal_dbm") is not None else w.get("signal_pct")
        return list(obs.values())
